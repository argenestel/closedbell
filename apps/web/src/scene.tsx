import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A painted scene from art/, served as WebP with a smaller file for phones. */
export function Scene({ name, alt, position = "center", sizes = "(min-width: 1024px) 70vw, 100vw", className }: { name: string; alt: string; position?: string; sizes?: string; className?: string }) {
  return (
    <img
      src={`/art/${name}-1600.webp`}
      srcSet={`/art/${name}-800.webp 800w, /art/${name}-1600.webp 1600w`}
      sizes={sizes}
      alt={alt}
      className={cn("scene-in absolute inset-0 size-full object-cover", className)}
      style={{ objectPosition: position }}
    />
  );
}

export type SceneInfo = { name: string; alt: string; position: string };

/** The stall at the hour it is in New York: dawn restock before the open, daylight, dusk after the close, deep night. */
export function sceneFor(now: Date, marketOpen: boolean): SceneInfo {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) + Number(parts.find((p) => p.type === "minute")?.value ?? 0) / 60;
  if (marketOpen || (h >= 9.5 && h < 16)) return { name: "day", alt: "The robot's stall in daylight beside the exchange", position: "72% 55%" };
  if (h >= 4 && h < 9.5) return { name: "restock", alt: "At dawn the robot wheels a cart of parcels to the stall", position: "50% 72%" };
  if (h >= 16 && h < 20) return { name: "hero", alt: "The robot's lit stall at dusk beside the closed exchange", position: "75% 62%" };
  return { name: "night", alt: "The robot's stall, the only light on the street late at night", position: "72% 58%" };
}

/** A rounded painted card that heads a page: the scene drifts slowly behind whatever sits on it. */
export function SceneCard({ scene, sizes = "(min-width: 1024px) 780px, 100vw", className, children }: { scene: SceneInfo; sizes?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("dusk relative isolate overflow-hidden rounded-[22px]", className)}>
      {/* Keyed by scene so a change of hour fades the new painting in. */}
      <Scene key={scene.name} name={scene.name} alt={scene.alt} position={scene.position} sizes={sizes} className="scene-drift" />
      <div className="grain" aria-hidden="true" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0b1024]/70 via-[#0b1024]/10 to-transparent" aria-hidden="true" />
      <div className="relative flex h-full flex-col justify-between gap-4 p-5 sm:p-6">{children}</div>
    </div>
  );
}

export const VAULT_SCENE: SceneInfo = { name: "vault", alt: "The robot counts coins into jars in a lamp-lit vault while a cat sleeps", position: "30% 60%" };
export const LOG_SCENE: SceneInfo = { name: "analyst", alt: "The robot reads the night's news under a desk lamp", position: "70% 45%" };
export const LEDGER_SCENE: SceneInfo = { name: "ledger", alt: "The robot writes the hour's figures into a large ledger under a green banker's lamp", position: "62% 50%" };
export const CUTAWAY_SCENE: SceneInfo = { name: "cutaway", alt: "A cutaway of the stall at night: the robot hands a parcel across the counter, the news desk sits upstairs, the vault and a sleeping cat below", position: "62% 50%" };
