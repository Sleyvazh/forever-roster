import { classColor } from "@forever/game-data";
import type { CSSProperties } from "react";

/** Nom d'un perso dans la couleur de sa classe (assombrie sur le thème clair). */
export function CharName({ name, cls, as: Tag = "b", className }: { name: string; cls: string | null | undefined; as?: "b" | "span"; className?: string }) {
  return <Tag className={`cn${cls === "Shaman" ? " sha" : ""}${className ? ` ${className}` : ""}`} style={cls ? { "--cc": classColor(cls) } as CSSProperties : undefined}>{name}</Tag>;
}
