export const APP_VERSION = __APP_VERSION__;
export const APP_COMMIT = __APP_COMMIT__;
export const APP_BUILD_TIME = __APP_BUILD_TIME__;
export const APP_ENV = import.meta.env.DEV ? 'LOCAL' : 'LIVE';
export const APP_VERSION_SHORT = `v${APP_VERSION}`;
export const APP_VERSION_LABEL = `v${APP_VERSION} · ${APP_COMMIT}`;
