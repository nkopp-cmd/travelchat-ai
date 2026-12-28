/**
 * Stop texts can carry markdown source links ("... [Tourism Board](https://...)").
 * Travellers read plain text: a link after the last sentence is a source and is removed,
 * a link inside a sentence keeps its words.
 */
const LINK = /\[([^\]\n]*)\]\((?:https?:\/\/|\/)[^\s)]*(?:\s+"[^"]*")?\)/g;
const TRAILING_SOURCES = new RegExp(`([.!?])(?:[\\s,;|]*(?:sources?:\\s*)?${LINK.source})+[\\s.]*$`, "i");

export function plainDescription(text: string): string {
  return text
    .replace(TRAILING_SOURCES, "$1")
    .replace(LINK, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
