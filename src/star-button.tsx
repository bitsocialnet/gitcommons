import { useState } from "react";
import { Star as StarIcon } from "lucide-react";
import { toggleStar, useStars, type Star } from "./stars.ts";

/** Saves a repository to this device's Starred page. */
export function StarButton({ star, compact }: { star: Omit<Star, "at">; compact?: boolean }) {
  const starred = useStars().some(({ id }) => id === star.id);
  const [error, setError] = useState("");
  const label = (starred ? "Unstar " : "Star ") + star.name;
  return (
    <button
      type="button"
      className={"star" + (compact ? " compact" : " subtle")}
      aria-pressed={starred}
      aria-label={label}
      title={
        error || (starred ? "On your Starred page" : "Follow this repository on your Starred page")
      }
      onClick={() => {
        try {
          toggleStar(star);
          setError("");
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not save this star.");
        }
      }}
    >
      <StarIcon size={compact ? 18 : 16} aria-hidden />
      {!compact && (
        <span role={error ? "alert" : undefined}>{error || (starred ? "Starred" : "Star")}</span>
      )}
    </button>
  );
}
