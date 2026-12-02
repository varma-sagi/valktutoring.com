/**
 * Expo Config Plugin enforcing backup exclusion & app-private DRM storage policies
 * during `expo prebuild` for Android (allowBackup=false) and iOS (UIFileSharingEnabled=false).
 */
module.exports = function withOfflineDrmSecurity(config) {
  config.android = {
    ...(config.android || {}),
    allowBackup: false,
  };
  config.ios = {
    ...(config.ios || {}),
    infoPlist: {
      ...((config.ios && config.ios.infoPlist) || {}),
      UIFileSharingEnabled: false,
      LSSupportsOpeningDocumentsInPlace: false,
    },
  };
  return config;
};
