// Model times can use a 24-hour clock. Filler stops use AM/PM. Untimed stops sort last.
export function activityTimeMinutes({ time }: { time?: string }): number {
  const match = typeof time === "string" && time.trim().match(/^(\d{1,2})(?::([0-5]\d))?\s*([ap]m)?$/i);
  if (!match) return Infinity;
  const [, hour, minutes, suffix] = match;
  let hours = Number(hour);
  if (suffix) {
    if (hours < 1 || hours > 12) return Infinity;
    hours = hours % 12 + (suffix.toLowerCase() === "pm" ? 12 : 0);
  } else if (!minutes || hours > 23) {
    return Infinity;
  }
  return hours * 60 + Number(minutes ?? 0);
}

export function previewTime(activity: { time?: string }): string {
  const minutes = activityTimeMinutes(activity);
  if (!Number.isFinite(minutes)) return activity.time?.trim() || "Flexible";
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
