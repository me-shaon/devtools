import { useMemo, useState, type DragEvent } from "react";
import { Search } from "lucide-react";
import { CATEGORIES, OPERATIONS, type Operation } from "@/utils/recipe/ops";

export const DRAG_OPERATION = "application/x-devtools-recipe-op";

/** Matches every word of the query against the name, the id and the category. */
function matches(operation: Operation, words: string[]): boolean {
  const haystack = `${operation.name} ${operation.id} ${operation.category}`.toLowerCase();
  return words.every((w) => haystack.includes(w));
}

export function OperationList({ onAdd }: { onAdd: (opId: string) => void }) {
  const [query, setQuery] = useState("");
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const found = useMemo(() => OPERATIONS.filter((o) => matches(o, words)), [words]);

  const onDragStart = (event: DragEvent<HTMLButtonElement>, id: string) => {
    event.dataTransfer.setData(DRAG_OPERATION, id);
    event.dataTransfer.effectAllowed = "copy";
  };

  const button = (operation: Operation) => (
    <li key={operation.id}>
      <button type="button" className="recipe-op" draggable onDragStart={(e) => onDragStart(e, operation.id)} onClick={() => onAdd(operation.id)} title={`Add ${operation.name}`}>
        {operation.name}
      </button>
    </li>
  );

  return (
    <div className="recipe-ops">
      <div className="recipe-search">
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found.length) {
              e.preventDefault();
              onAdd(found[0].id);
            }
          }}
          placeholder="Search"
          aria-label="Search operations"
          spellCheck={false}
        />
      </div>
      <div className="recipe-op-scroll">
        {!found.length ? (
          <p className="recipe-muted">No match.</p>
        ) : words.length ? (
          <ul aria-label="Matching operations">{found.map(button)}</ul>
        ) : (
          CATEGORIES.map((category) => (
            <section key={category} aria-label={category}>
              <h3>{category}</h3>
              <ul>{found.filter((o) => o.category === category).map(button)}</ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
