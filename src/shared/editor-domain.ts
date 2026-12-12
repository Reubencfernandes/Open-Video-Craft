/**
 * Public editor-domain API.
 *
 * Consumers import this compatibility barrel instead of reaching into the
 * implementation modules. The domain is split into:
 * - types: serializable contracts
 * - schema: defaults, migration, and runtime validation
 * - operations: atomic timeline-edit geometry
 */
export * from "./editor-domain/types";
export * from "./editor-domain/schema";
export * from "./editor-domain/operations";
export * from "./editor-domain/audio-levels";
export * from "./editor-domain/cleanup";
export * from "./editor-domain/chapters";
export * from "./editor-domain/brand";
export * from "./editor-domain/redaction";
export * from "./editor-domain/shapes";
export * from "./editor-domain/audio-cleanup";
export * from "./editor-domain/color";
export * from "./editor-domain/translations";
export * from "./editor-domain/transcript";
export * from "./editor-domain/pointer";
export * from "./editor-domain/canvas";
export * from "./editor-domain/keyframes";
export * from "./editor-domain/tracks";
