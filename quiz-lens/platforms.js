export const PLATFORMS = Object.freeze({
  wayground: Object.freeze({
    id: "wayground",
    label: "Wayground",
    autoWatch: true,
    quickStream: true,
    batchCapable: false
  }),
  "google-forms": Object.freeze({
    id: "google-forms",
    label: "Google Forms",
    autoWatch: true,
    quickStream: true,
    batchCapable: true
  }),
  kahoot: Object.freeze({
    id: "kahoot",
    label: "Kahoot",
    autoWatch: true,
    quickStream: true,
    batchCapable: false
  }),
  quizlet: Object.freeze({
    id: "quizlet",
    label: "Quizlet",
    autoWatch: true,
    quickStream: true,
    batchCapable: false
  }),
  blooket: Object.freeze({
    id: "blooket",
    label: "Blooket",
    autoWatch: true,
    quickStream: true,
    batchCapable: false
  }),
  gimkit: Object.freeze({
    id: "gimkit",
    label: "Gimkit",
    autoWatch: true,
    quickStream: true,
    batchCapable: false
  }),
  moodle: Object.freeze({
    id: "moodle",
    label: "Moodle / UTH",
    autoWatch: true,
    quickStream: true,
    batchCapable: true
  }),
  azota: Object.freeze({
    id: "azota",
    label: "Azota",
    autoWatch: true,
    quickStream: true,
    batchCapable: true
  }),
  generic: Object.freeze({
    id: "generic",
    label: "Trang web",
    autoWatch: false,
    quickStream: false,
    batchCapable: true
  })
});

export function detectPlatform(value) {
  if (typeof value !== "string" || !value) return PLATFORMS.generic;
  let url;
  try {
    url = new URL(value);
  } catch {
    return PLATFORMS.generic;
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== "https:" && protocol !== "http:") return PLATFORMS.generic;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const path = url.pathname.toLowerCase();

  if (protocol === "https:" && /(?:^|\.)(?:wayground|quizizz)\.com$/i.test(host)) {
    return PLATFORMS.wayground;
  }
  if (host === "docs.google.com" && /^\/forms\//i.test(path)) {
    return PLATFORMS["google-forms"];
  }
  if (/(?:^|\.)kahoot\.it$/i.test(host)) {
    return PLATFORMS.kahoot;
  }
  if (/(?:^|\.)quizlet\.com$/i.test(host)) {
    return PLATFORMS.quizlet;
  }
  if (/(?:^|\.)blooket\.com$/i.test(host)) {
    return PLATFORMS.blooket;
  }
  if (/(?:^|\.)gimkit\.com$/i.test(host)) {
    return PLATFORMS.gimkit;
  }
  if (/(?:^|\.)azota\.vn$/i.test(host)) {
    return PLATFORMS.azota;
  }
  if (host === "courses.ut.edu.vn" || /\/mod\/quiz\//i.test(path)) {
    return PLATFORMS.moodle;
  }
  return PLATFORMS.generic;
}

export function isWaygroundUrl(value) {
  return detectPlatform(value).id === "wayground";
}

export function isQuickPlatformUrl(value) {
  return detectPlatform(value).quickStream === true;
}

export function isAutoWatchUrl(value) {
  return detectPlatform(value).autoWatch === true;
}
