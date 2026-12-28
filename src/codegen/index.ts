/** Barrel module re-exporting the codegen package's public API. */
export { parseSpec, renderInterface, renderNativeSpec } from './spec';
export { SOURCE_START, SOURCE_END, HEADER_START, HEADER_END } from './constants';
export { abiFingerprint } from './renderers';
export { renderProjectBindings, resolveOutsideReference, toPosixRelative } from './project';
