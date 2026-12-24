/** Icônes au trait des boutons (24/12), à la place des caractères ✎ ▾ ✕ que chaque système dessine à sa façon. */
const PATHS = {
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  edit: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z",
  worn: "M5 15a7 7 0 0 1 14 0v4H5zM9 19v-4h6v4M12 8V5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  swap: "M4 8h14l-3-3M20 16H6l3 3",
  down: "M6 9l6 6 6-6",
} as const;
export type UiIconName = keyof typeof PATHS;

export function UiIcon({ name, size = 18 }: { name: UiIconName; size?: number }) {
  return (
    <svg className="ui-ic" aria-hidden="true" viewBox="0 0 24 24" width={size} height={size}>
      <path d={PATHS[name]} />
    </svg>
  );
}
