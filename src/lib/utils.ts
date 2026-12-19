import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Shorten a `.sp` address for display, keeping the `.sp` suffix. */
export function shortenAddress(address: string, head = 5, tail = 5): string {
  if (!address) return "";
  const suffix = address.endsWith(".sp") ? ".sp" : "";
  const body = suffix ? address.slice(0, -3) : address;
  if (body.length <= head + tail + 1) return address;
  return `${body.slice(0, head)}…${body.slice(-tail)}${suffix}`;
}
