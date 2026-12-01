// Whether the renderer may expose hooks for the end-to-end tests (issue #32): only in a
// build that is not packaged. The LiveKit end-to-end tests run the unpackaged build; an
// installed app answers `false`, and the renderer then defines no hook at all.

/** Test hooks for an app that `isPackaged` or not: never for a packaged one. */
export const testHooksFor = (app: { readonly isPackaged: boolean }): boolean => !app.isPackaged;
