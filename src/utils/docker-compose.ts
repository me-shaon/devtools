import { Document, isScalar, isSeq, Scalar } from "yaml";

/** Converts `docker run` commands into a Compose Specification file. Text only: nothing talks to Docker. */

export interface ConvertResult {
  yaml: string;
  warnings: string[];
  /** Service names, in input order. */
  services: string[];
}

const SEPARATORS = new Set(["&&", "||", ";", "|", "&"]);

interface Token {
  value: string;
  /** True for an unquoted command separator such as `&&` or a line break. */
  separator: boolean;
}

function tokenize(command: string): Token[] {
  // Join line continuations: bash `\`, PowerShell backtick, and cmd caret.
  const text = command.replace(/\r\n?/g, "\n").replace(/\\\n/g, "").replace(/[ \t][`^]\n/g, " ");
  const tokens: Token[] = [];
  let word = "";
  let inWord = false;
  const push = () => {
    if (inWord) tokens.push({ value: word, separator: false });
    word = "";
    inWord = false;
  };
  const separator = (value: string) => {
    push();
    if (tokens.length && !tokens[tokens.length - 1].separator) tokens.push({ value, separator: true });
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) throw new Error("Unterminated single quote.");
      word += text.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (char === '"') {
      inWord = true;
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === "\\" && /["\\$`]/.test(text[j + 1] ?? "")) j++;
        word += text[j];
      }
      if (j >= text.length) throw new Error("Unterminated double quote.");
      i = j;
    } else if (char === "\\") {
      word += text[i + 1] ?? "";
      inWord = true;
      i++;
    } else if (char === "\n") {
      separator(";");
    } else if (char === " " || char === "\t") {
      push();
    } else if (char === "#" && !inWord) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (char === "&" || char === "|" || char === ";") {
      const pair = text.slice(i, i + 2);
      if (pair === "&&" || pair === "||") i++;
      separator(SEPARATORS.has(pair) ? pair : char);
    } else {
      word += char;
      inWord = true;
    }
  }
  push();
  if (tokens.length && tokens[tokens.length - 1].separator) tokens.pop();
  return tokens;
}

/**
 * Splits a shell command into words. Handles single and double quotes, backslash escapes,
 * and backslash-newline continuations. Unquoted `&&`, `||`, `;`, `|`, and `&` stay as their own tokens.
 */
export function tokenizeShell(command: string): string[] {
  return tokenize(command).map((token) => token.value);
}

function splitCommands(input: string): string[][] {
  const commands: string[][] = [[]];
  for (const token of tokenize(input)) {
    if (token.separator) commands.push([]);
    else commands[commands.length - 1].push(token.value);
  }
  return commands.filter((words) => words.length > 0);
}

/** Returns the words after `docker run`, or null for another command. */
function runArguments(words: string[]): string[] | null {
  let i = 0;
  if (words[i] === "$") i++;
  if (words[i] === "sudo") i++;
  if (!/^(docker|podman)(\.exe)?$/.test(words[i] ?? "")) return null;
  i++;
  if (words[i] === "container") i++;
  if (words[i] !== "run") return null;
  return words.slice(i + 1);
}

// ---------------------------------------------------------------------------
// Flags

type Service = Record<string, unknown>;

interface ServiceState {
  service: Service;
  name?: string;
  warnings: string[];
  namedVolumes: Set<string>;
  networks: string[];
  aliases: string[];
}

type Handler = (state: ServiceState, value: string) => void;

interface FlagSpec {
  takesValue: boolean;
  apply?: Handler;
}

const list = (key: string): Handler => (state, value) => {
  const current = (state.service[key] as string[] | undefined) ?? [];
  state.service[key] = [...current, value];
};
const text = (key: string): Handler => (state, value) => {
  state.service[key] = value;
};
const flag = (key: string): Handler => (state, value) => {
  if (value !== "false") state.service[key] = true;
};
const map = (key: string): Handler => (state, value) => {
  const eq = value.indexOf("=");
  const current = (state.service[key] as Record<string, string> | undefined) ?? {};
  state.service[key] = { ...current, [eq < 0 ? value : value.slice(0, eq)]: eq < 0 ? "" : value.slice(eq + 1) };
};
const nested = (parent: string, key: string, convert: (value: string) => unknown = (v) => v): Handler => (state, value) => {
  const current = (state.service[parent] as Record<string, unknown> | undefined) ?? {};
  state.service[parent] = { ...current, [key]: convert(value) };
};
const numberOrText = (value: string) => (/^\d+(\.\d+)?$/.test(value) ? Number(value) : value);

const WINDOWS_PATH = /^[A-Za-z]:[\\/]/;
// Docker volume names have at least two characters, so `C:` is a Windows drive.
const VOLUME_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]+$/;

const addVolume: Handler = (state, value) => {
  list("volumes")(state, value);
  if (WINDOWS_PATH.test(value)) return;
  const colon = value.indexOf(":");
  if (colon > 0 && VOLUME_NAME.test(value.slice(0, colon))) state.namedVolumes.add(value.slice(0, colon));
};

const MOUNT_KEYS: Record<string, string> = { source: "source", src: "source", target: "target", destination: "target", dst: "target", type: "type" };

const addMount: Handler = (state, value) => {
  const mount: Record<string, unknown> = {};
  for (const part of value.split(",")) {
    const eq = part.indexOf("=");
    const key = (eq < 0 ? part : part.slice(0, eq)).trim();
    const setting = eq < 0 ? "true" : part.slice(eq + 1);
    if (key in MOUNT_KEYS) mount[MOUNT_KEYS[key]] = setting;
    else if (key === "readonly" || key === "ro") mount.read_only = setting !== "false" && setting !== "0";
    else if (key === "bind-propagation") mount.bind = { propagation: setting };
    else if (key === "volume-nocopy") mount.volume = { nocopy: setting !== "false" };
    else if (key === "tmpfs-size") mount.tmpfs = { size: numberOrText(setting) };
    else if (key === "consistency") mount.consistency = setting;
    else state.warnings.push(`Not converted: --mount option ${key}`);
  }
  const ordered: Record<string, unknown> = { type: mount.type ?? "volume" };
  for (const [key, setting] of Object.entries(mount)) if (key !== "type") ordered[key] = setting;
  if (ordered.type === "volume" && typeof ordered.source === "string" && VOLUME_NAME.test(ordered.source)) state.namedVolumes.add(ordered.source);
  const current = (state.service.volumes as unknown[] | undefined) ?? [];
  state.service.volumes = [...current, ordered];
};

const NETWORK_MODES = /^(host|none|bridge|default|container:.+|service:.+|ns:.+)$/;

const addNetwork: Handler = (state, value) => {
  if (NETWORK_MODES.test(value)) state.service.network_mode = value;
  else state.networks.push(value);
};

const addUlimit: Handler = (state, value) => {
  const [name, limits = ""] = value.split("=");
  const [soft, hard] = limits.split(":");
  const current = (state.service.ulimits as Record<string, unknown> | undefined) ?? {};
  state.service.ulimits = { ...current, [name]: hard === undefined ? numberOrText(soft) : { soft: numberOrText(soft), hard: numberOrText(hard) } };
};

const addGpus: Handler = (state, value) => {
  const device: Record<string, unknown> = { driver: "nvidia" };
  const capabilities = ["gpu"];
  let key = "count";
  const values: Record<string, string[]> = {};
  // `--gpus '"device=0,1"'` keeps its inner quotes so the comma stays in one value.
  for (const part of value.replace(/"/g, "").split(",")) {
    const eq = part.indexOf("=");
    if (eq >= 0) key = part.slice(0, eq);
    (values[key] ??= []).push(eq >= 0 ? part.slice(eq + 1) : part);
  }
  if (values.driver) device.driver = values.driver[0];
  if (values.count) device.count = values.count[0] === "all" ? "all" : numberOrText(values.count[0]);
  if (values.device) device.device_ids = values.device;
  if (values.capabilities) capabilities.push(...values.capabilities.filter((c) => c !== "gpu"));
  device.capabilities = capabilities;
  state.service.deploy = { resources: { reservations: { devices: [device] } } };
};

const RM_WARNING = "Compose has no --rm option. Use docker compose run --rm for a one-off container.";

const VALUE_FLAGS: Record<string, Handler> = {
  "--name": (state, value) => {
    state.name = value;
    state.service.container_name = value;
  },
  "--publish": list("ports"),
  "--expose": list("expose"),
  "--volume": addVolume,
  "--mount": addMount,
  "--env": list("environment"),
  "--env-file": list("env_file"),
  "--label": list("labels"),
  "--restart": text("restart"),
  "--workdir": text("working_dir"),
  "--user": text("user"),
  "--network": addNetwork,
  "--network-alias": (state, value) => state.aliases.push(value),
  "--hostname": text("hostname"),
  "--domainname": text("domainname"),
  "--entrypoint": (state, value) => {
    state.service.entrypoint = value ? [value] : [];
  },
  "--add-host": list("extra_hosts"),
  "--dns": list("dns"),
  "--dns-search": list("dns_search"),
  "--dns-option": list("dns_opt"),
  "--cap-add": list("cap_add"),
  "--cap-drop": list("cap_drop"),
  "--tmpfs": list("tmpfs"),
  "--device": list("devices"),
  "--group-add": list("group_add"),
  "--ulimit": addUlimit,
  "--memory": text("mem_limit"),
  "--memory-reservation": text("mem_reservation"),
  "--memory-swap": text("memswap_limit"),
  "--cpus": (state, value) => {
    state.service.cpus = numberOrText(value);
  },
  "--cpu-shares": (state, value) => {
    state.service.cpu_shares = numberOrText(value);
  },
  "--cpuset-cpus": text("cpuset"),
  "--pids-limit": (state, value) => {
    state.service.pids_limit = numberOrText(value);
  },
  "--shm-size": text("shm_size"),
  "--platform": text("platform"),
  "--pull": text("pull_policy"),
  "--stop-signal": text("stop_signal"),
  "--stop-timeout": (state, value) => {
    state.service.stop_grace_period = /^\d+$/.test(value) ? `${value}s` : value;
  },
  "--health-cmd": nested("healthcheck", "test", (value) => ["CMD-SHELL", value]),
  "--health-interval": nested("healthcheck", "interval"),
  "--health-timeout": nested("healthcheck", "timeout"),
  "--health-retries": nested("healthcheck", "retries", numberOrText),
  "--health-start-period": nested("healthcheck", "start_period"),
  "--health-start-interval": nested("healthcheck", "start_interval"),
  "--log-driver": nested("logging", "driver"),
  "--log-opt": (state, value) => {
    const logging = (state.service.logging as Record<string, unknown> | undefined) ?? {};
    const eq = value.indexOf("=");
    const options = { ...((logging.options as Record<string, string> | undefined) ?? {}), [value.slice(0, eq < 0 ? undefined : eq)]: eq < 0 ? "" : value.slice(eq + 1) };
    state.service.logging = { ...logging, options };
  },
  "--gpus": addGpus,
  "--security-opt": list("security_opt"),
  "--sysctl": map("sysctls"),
  "--ipc": text("ipc"),
  "--pid": text("pid"),
  "--uts": text("uts"),
  "--userns": text("userns_mode"),
  "--cgroupns": text("cgroup"),
  "--cgroup-parent": text("cgroup_parent"),
  "--runtime": text("runtime"),
  "--isolation": text("isolation"),
  "--mac-address": text("mac_address"),
  "--oom-score-adj": (state, value) => {
    state.service.oom_score_adj = numberOrText(value);
  },
  "--storage-opt": map("storage_opt"),
};

const BOOLEAN_FLAGS: Record<string, Handler | null> = {
  "--detach": null,
  "--rm": (state) => state.warnings.push(RM_WARNING),
  "--tty": flag("tty"),
  "--interactive": flag("stdin_open"),
  "--privileged": flag("privileged"),
  "--read-only": flag("read_only"),
  "--init": flag("init"),
  "--oom-kill-disable": flag("oom_kill_disable"),
  "--no-healthcheck": (state, value) => {
    if (value !== "false") state.service.healthcheck = { disable: true };
  },
};

/** Docker flags that take a value but have no Compose key. Their value is skipped with the flag. */
const UNSUPPORTED_VALUE_FLAGS = new Set([
  "--attach", "--blkio-weight", "--blkio-weight-device", "--cidfile", "--cpu-period", "--cpu-quota", "--cpu-rt-period",
  "--cpu-rt-runtime", "--cpuset-mems", "--detach-keys", "--device-cgroup-rule", "--device-read-bps", "--device-read-iops",
  "--device-write-bps", "--device-write-iops", "--ip", "--ip6", "--kernel-memory",
  "--label-file", "--link", "--link-local-ip", "--memory-swappiness", "--volume-driver",
  "--volumes-from", "--annotation", "--cpu-count", "--cpu-percent", "--io-maxbandwidth", "--io-maxiops",
]);

const SHORT_FLAGS: Record<string, string> = {
  d: "--detach",
  i: "--interactive",
  t: "--tty",
  e: "--env",
  p: "--publish",
  v: "--volume",
  l: "--label",
  w: "--workdir",
  u: "--user",
  h: "--hostname",
  m: "--memory",
  a: "--attach",
  c: "--cpu-shares",
};

const ALIASES: Record<string, string> = { "--net": "--network", "--net-alias": "--network-alias", "--dns-opt": "--dns-option" };

const KEY_ORDER = [
  "image", "container_name", "hostname", "domainname", "platform", "pull_policy", "entrypoint", "command", "user",
  "working_dir", "restart", "init", "tty", "stdin_open", "privileged", "read_only", "ports", "expose", "environment",
  "env_file", "volumes", "tmpfs", "network_mode", "networks", "extra_hosts", "dns", "dns_search", "dns_opt", "labels",
  "cap_add", "cap_drop", "security_opt", "devices", "group_add", "sysctls", "ulimits", "ipc", "pid", "uts", "userns_mode",
  "cgroup", "cgroup_parent", "runtime", "isolation", "mac_address", "mem_limit", "mem_reservation", "memswap_limit",
  "cpus", "cpu_shares", "cpuset", "pids_limit", "shm_size", "oom_kill_disable", "oom_score_adj", "storage_opt",
  "stop_signal", "stop_grace_period", "healthcheck", "logging", "deploy",
];

const HEALTH_ORDER = ["test", "interval", "timeout", "retries", "start_period", "start_interval", "disable"];

function ordered(object: Record<string, unknown>, order: string[]) {
  const result: Record<string, unknown> = {};
  for (const key of order) if (key in object) result[key] = object[key];
  for (const key of Object.keys(object)) if (!(key in result)) result[key] = object[key];
  return result;
}

/** `ghcr.io/org/app:1.2` gives `app`. */
function imageName(image: string) {
  const withoutDigest = image.split("@")[0];
  const last = withoutDigest.split("/").pop() ?? withoutDigest;
  const name = last.split(":")[0].replace(/[^A-Za-z0-9._-]/g, "-");
  return name || "app";
}

function parseRun(args: string[]): ServiceState {
  const state: ServiceState = { service: {}, warnings: [], namedVolumes: new Set(), networks: [], aliases: [] };
  let i = 0;
  const next = (name: string) => {
    if (i + 1 >= args.length) throw new Error(`Add a value after ${name}.`);
    return args[++i];
  };
  const applyLong = (name: string, inline: string | undefined) => {
    const long = ALIASES[name] ?? name;
    if (long in VALUE_FLAGS) VALUE_FLAGS[long](state, inline ?? next(name));
    else if (long in BOOLEAN_FLAGS) BOOLEAN_FLAGS[long]?.(state, inline ?? "true");
    else {
      if (UNSUPPORTED_VALUE_FLAGS.has(long) && inline === undefined) next(name);
      state.warnings.push(`Not converted: ${long}`);
    }
  };

  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      i++;
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      applyLong(eq < 0 ? arg : arg.slice(0, eq), eq < 0 ? undefined : arg.slice(eq + 1));
    } else if (arg.startsWith("-") && arg.length > 1) {
      // A cluster such as `-dit`, or a short flag with its value attached, such as `-p8080:80`.
      for (let j = 1; j < arg.length; j++) {
        const long = SHORT_FLAGS[arg[j]];
        if (!long) {
          state.warnings.push(arg[j] === "P" ? "Not converted: -P. List each port with ports." : `Not converted: -${arg[j]}`);
          continue;
        }
        if (long in BOOLEAN_FLAGS) {
          applyLong(long, undefined);
          continue;
        }
        let value = arg.slice(j + 1);
        if (value.startsWith("=")) value = value.slice(1);
        applyLong(long, value || next(`-${arg[j]}`));
        break;
      }
    } else break;
  }

  if (i >= args.length) throw new Error("Add an image to the docker run command.");
  state.service.image = args[i];
  const command = args.slice(i + 1);
  if (command.length) state.service.command = command;
  return state;
}

function finishService(state: ServiceState, topNetworks: Set<string>) {
  const { service } = state;
  if (state.networks.length) {
    for (const network of state.networks) topNetworks.add(network);
    service.networks = state.aliases.length
      ? Object.fromEntries(state.networks.map((network, index) => [network, index === 0 ? { aliases: state.aliases } : {}]))
      : state.networks;
  } else if (state.aliases.length) {
    state.warnings.push("Not converted: --network-alias. It needs a custom --network.");
  }
  if (service.healthcheck) service.healthcheck = ordered(service.healthcheck as Record<string, unknown>, HEALTH_ORDER);
  return ordered(service, KEY_ORDER);
}

/** Builds the Compose object for one or more `docker run` commands. */
export function buildCompose(input: string): { compose: Record<string, unknown>; warnings: string[] } {
  const commands = splitCommands(input);
  const runs = commands.map((words) => ({ words, args: runArguments(words) }));
  if (!runs.some((run) => run.args)) throw new Error("Enter a docker run command.");

  const services: Record<string, unknown> = {};
  const volumes = new Set<string>();
  const networks = new Set<string>();
  const perService: { name: string; warnings: string[] }[] = [];
  const skipped: string[] = [];

  for (const run of runs) {
    if (!run.args) {
      skipped.push(`Skipped: ${run.words.join(" ")}`);
      continue;
    }
    const state = parseRun(run.args);
    const base = state.name ?? imageName(String(state.service.image));
    let name = base;
    for (let n = 2; name in services; n++) name = `${base}-${n}`;
    services[name] = finishService(state, networks);
    state.namedVolumes.forEach((volume) => volumes.add(volume));
    perService.push({ name, warnings: state.warnings });
  }

  const compose: Record<string, unknown> = { services };
  if (volumes.size) compose.volumes = Object.fromEntries([...volumes].map((volume) => [volume, {}]));
  if (networks.size) compose.networks = Object.fromEntries([...networks].map((network) => [network, { external: true }]));

  const prefix = perService.length > 1;
  const warnings = [
    ...perService.flatMap(({ name, warnings: list }) => list.map((warning) => (prefix ? `${name}: ${warning}` : warning))),
    ...[...networks].map((network) => `The ${network} network is external. Create it with docker network create ${network}, or delete external: true so Compose creates it.`),
    ...skipped,
  ];
  return { compose, warnings: [...new Set(warnings)] };
}

/** Converts one or more `docker run` commands, one per line or joined with `&&` or `;`, into compose.yaml text. */
export function dockerRunToCompose(input: string): ConvertResult {
  const { compose, warnings } = buildCompose(input);
  // YAML 1.1 rules quote values such as "yes" and "1:30" that older parsers read as booleans or numbers.
  const doc = new Document(compose, { version: "1.1" });
  // Quote ports, as the Compose docs do, so "22:22" never reads as a base-60 number.
  for (const name of Object.keys(compose.services as object)) {
    for (const key of ["ports", "expose"]) {
      const seq = doc.getIn(["services", name, key], true);
      if (isSeq(seq)) for (const item of seq.items) if (isScalar(item)) item.type = Scalar.QUOTE_DOUBLE;
    }
  }
  return { yaml: doc.toString({ lineWidth: 0 }), warnings, services: Object.keys(compose.services as object) };
}
