import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { buildCompose, dockerRunToCompose, tokenizeShell } from "@/utils/docker-compose";

const compose = (input: string) => parse(dockerRunToCompose(input).yaml);
const service = (input: string, name: string) => compose(input).services[name];
const warnings = (input: string) => dockerRunToCompose(input).warnings;

describe("tokenizeShell", () => {
  it("handles quotes", () => {
    expect(tokenizeShell(`docker run -e "A=b c" -v '/x y:/z' img`)).toEqual(["docker", "run", "-e", "A=b c", "-v", "/x y:/z", "img"]);
  });

  it("handles escapes and joined quoted parts", () => {
    expect(tokenizeShell(String.raw`echo a\ b "c \"d\" \$e" 'x'"y"`)).toEqual(["echo", "a b", 'c "d" $e', "xy"]);
  });

  it("joins backslash-newline continuations, including CRLF", () => {
    expect(tokenizeShell("docker run \\\n  -d \\\r\n  nginx")).toEqual(["docker", "run", "-d", "nginx"]);
  });

  it("keeps command separators as their own tokens", () => {
    expect(tokenizeShell("a && b; c")).toEqual(["a", "&&", "b", ";", "c"]);
    expect(tokenizeShell(`a "&&" b`)).toEqual(["a", "&&", "b"]);
  });

  it("throws on an unterminated quote", () => {
    expect(() => tokenizeShell(`docker run -e "A=1 nginx`)).toThrow(/Unterminated double quote/);
  });
});

describe("dockerRunToCompose", () => {
  it("converts a basic command", () => {
    const result = compose("docker run -d --name web -p 8080:80 -v data:/usr/share/nginx/html --restart unless-stopped nginx:1.27");
    expect(result).toEqual({
      services: {
        web: {
          image: "nginx:1.27",
          container_name: "web",
          ports: ["8080:80"],
          volumes: ["data:/usr/share/nginx/html"],
          restart: "unless-stopped",
        },
      },
      volumes: { data: {} },
    });
    expect(result).not.toHaveProperty("version");
  });

  it("quotes ports in the output", () => {
    expect(dockerRunToCompose("docker run -p 8080:80 nginx").yaml).toContain('- "8080:80"');
  });

  it("reads --flag=value and --flag value forms", () => {
    expect(service("docker run --env=A=1 -e B alpine", "alpine").environment).toEqual(["A=1", "B"]);
    expect(service("docker run --name=api -p8080:80 alpine", "api").ports).toEqual(["8080:80"]);
  });

  it("puts arguments after the image into command", () => {
    expect(service(`docker run alpine sh -c "echo hi"`, "alpine").command).toEqual(["sh", "-c", "echo hi"]);
  });

  it("converts two commands joined with &&", () => {
    const result = compose("docker run --name db postgres:16 && docker run --name web nginx");
    expect(Object.keys(result.services)).toEqual(["db", "web"]);
    expect(dockerRunToCompose("docker run --name db postgres:16 && docker run --name web nginx").services).toEqual(["db", "web"]);
  });

  it("converts one command per line and names duplicates", () => {
    const result = compose("docker run nginx\ndocker run nginx\ndocker run nginx");
    expect(Object.keys(result.services)).toEqual(["nginx", "nginx-2", "nginx-3"]);
  });

  it("names a service from the image without registry, tag, or digest", () => {
    expect(Object.keys(compose("docker run ghcr.io/org/app:1.2").services)).toEqual(["app"]);
    expect(Object.keys(compose("docker run localhost:5000/team/api@sha256:abc").services)).toEqual(["api"]);
  });

  it("accepts sudo, docker container run, and podman run", () => {
    expect(compose("sudo docker container run redis").services.redis.image).toBe("redis");
    expect(compose("podman run redis").services.redis.image).toBe("redis");
    expect(compose("$ docker run redis").services.redis.image).toBe("redis");
  });

  it("splits short flag clusters", () => {
    const web = service("docker run -dit --rm nginx", "nginx");
    expect(web.tty).toBe(true);
    expect(web.stdin_open).toBe(true);
  });

  it("warns about --rm and unknown flags", () => {
    const list = warnings("docker run --rm --foo nginx");
    expect(list.some((w) => w.includes("--rm"))).toBe(true);
    expect(list).toContain("Not converted: --foo");
    expect(warnings("docker run -d nginx")).toEqual([]);
  });

  it("skips the value of a known flag that has no Compose key", () => {
    const result = dockerRunToCompose("docker run --cidfile /tmp/id nginx");
    expect(parse(result.yaml).services.nginx.image).toBe("nginx");
    expect(result.warnings).toContain("Not converted: --cidfile");
  });

  it("prefixes warnings with the service name when there are several services", () => {
    expect(warnings("docker run --foo nginx && docker run redis")).toContain("nginx: Not converted: --foo");
  });

  it("throws when the input is not a docker run command", () => {
    expect(() => dockerRunToCompose("ls -la")).toThrow("Enter a docker run command.");
    expect(() => dockerRunToCompose("docker ps")).toThrow("Enter a docker run command.");
  });

  it("throws when a command has no image", () => {
    expect(() => dockerRunToCompose("docker run -d --name web")).toThrow("Add an image to the docker run command.");
  });

  it("skips other commands next to docker run with a warning", () => {
    const result = dockerRunToCompose("docker pull nginx && docker run nginx");
    expect(Object.keys(parse(result.yaml).services)).toEqual(["nginx"]);
    expect(result.warnings).toContain("Skipped: docker pull nginx");
  });

  it("reads --dns-opt and skips Windows-only value flags", () => {
    const app = service("docker run --dns-opt ndots:2 --cpu-count 2 --io-maxiops 100 -p 80:80 nginx", "nginx");
    expect(app).toMatchObject({ image: "nginx", dns_opt: ["ndots:2"], ports: ["80:80"] });
    expect(app.command).toBeUndefined();
  });

  it("maps resource, process, and security flags", () => {
    const app = service(
      [
        "docker run --memory 512m --cpus 1.5 --shm-size 256m --privileged --read-only --init",
        "--cap-add NET_ADMIN --cap-drop ALL --security-opt no-new-privileges:true",
        "--sysctl net.core.somaxconn=1024 --ipc host --pid host --tmpfs /run --device /dev/fuse",
        "--ulimit nofile=1024:2048 --ulimit nproc=512 --platform linux/amd64 --pull always",
        "--stop-signal SIGINT --stop-timeout 30 -u 1000:1000 -w /app -h box --expose 9000",
        "--entrypoint /bin/sh --add-host host.docker.internal:host-gateway --dns 1.1.1.1",
        "-l tier=web --env-file .env app:latest",
      ].join(" "),
      "app",
    );
    expect(app).toMatchObject({
      image: "app:latest",
      hostname: "box",
      user: "1000:1000",
      working_dir: "/app",
      entrypoint: ["/bin/sh"],
      expose: ["9000"],
      env_file: [".env"],
      labels: ["tier=web"],
      extra_hosts: ["host.docker.internal:host-gateway"],
      dns: ["1.1.1.1"],
      cap_add: ["NET_ADMIN"],
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
      sysctls: { "net.core.somaxconn": "1024" },
      ipc: "host",
      pid: "host",
      privileged: true,
      read_only: true,
      init: true,
      tmpfs: ["/run"],
      devices: ["/dev/fuse"],
      ulimits: { nofile: { soft: 1024, hard: 2048 }, nproc: 512 },
      mem_limit: "512m",
      cpus: 1.5,
      shm_size: "256m",
      platform: "linux/amd64",
      pull_policy: "always",
      stop_signal: "SIGINT",
      stop_grace_period: "30s",
    });
  });

  it("builds a healthcheck and logging block", () => {
    const app = service(
      `docker run --health-cmd "curl -f http://localhost || exit 1" --health-interval 30s --health-timeout 5s --health-retries 3 --health-start-period 10s --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 app`,
      "app",
    );
    expect(app.healthcheck).toEqual({ test: ["CMD-SHELL", "curl -f http://localhost || exit 1"], interval: "30s", timeout: "5s", retries: 3, start_period: "10s" });
    expect(app.logging).toEqual({ driver: "json-file", options: { "max-size": "10m", "max-file": "3" } });
    expect(service("docker run --no-healthcheck app", "app").healthcheck).toEqual({ disable: true });
  });

  it("maps --gpus to a device reservation", () => {
    const devices = (flag: string) => service(`docker run --gpus ${flag} app`, "app").deploy.resources.reservations.devices;
    expect(devices("all")).toEqual([{ driver: "nvidia", count: "all", capabilities: ["gpu"] }]);
    expect(devices("2")).toEqual([{ driver: "nvidia", count: 2, capabilities: ["gpu"] }]);
    expect(devices(`'"device=0,1"'`)).toEqual([{ driver: "nvidia", device_ids: ["0", "1"], capabilities: ["gpu"] }]);
  });

  it("maps network modes and custom networks", () => {
    expect(service("docker run --network host app", "app").network_mode).toBe("host");
    expect(service("docker run --net container:db app", "app").network_mode).toBe("container:db");
    const result = dockerRunToCompose("docker run --network backend --network-alias api app");
    const parsed = parse(result.yaml);
    expect(parsed.services.app.networks).toEqual({ backend: { aliases: ["api"] } });
    expect(parsed.networks).toEqual({ backend: { external: true } });
    expect(result.warnings.some((w) => w.includes("docker network create backend"))).toBe(true);
    expect(parse(dockerRunToCompose("docker run --network backend app").yaml).services.app.networks).toEqual(["backend"]);
  });

  it("converts --mount to the long volume syntax", () => {
    const result = compose("docker run --mount type=bind,source=/src,target=/app,readonly --mount source=cache,target=/cache app");
    expect(result.services.app.volumes).toEqual([
      { type: "bind", source: "/src", target: "/app", read_only: true },
      { type: "volume", source: "cache", target: "/cache" },
    ]);
    expect(result.volumes).toEqual({ cache: {} });
  });

  it("does not add bind mounts or anonymous volumes to the top-level volumes", () => {
    const result = compose("docker run -v /host:/data -v ./conf:/etc/conf:ro -v /cache -v C:\\x:/y app");
    expect(result.volumes).toBeUndefined();
  });

  it("produces YAML that parses back to the same object", () => {
    const input = `docker run -d --name web -p 8080:80 -e "MSG=hello world" -v data:/data --health-cmd "pg_isready" nginx:1.27 nginx -g "daemon off;"`;
    const { yaml } = dockerRunToCompose(input);
    expect(parse(yaml)).toEqual(buildCompose(input).compose);
    expect(parse(yaml).services.web.command).toEqual(["nginx", "-g", "daemon off;"]);
    expect(parse(yaml).services.web.environment).toEqual(["MSG=hello world"]);
    expect(yaml.endsWith("\n")).toBe(true);
  });
});
