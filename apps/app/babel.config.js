// The default Expo setup keeps modern JavaScript for the web build, which old phone browsers
// (Android 9 WebView, old vivo / Samsung / Mi browsers) cannot read: the app stays blank or its
// buttons do nothing. For the web build we also translate newer syntax into older equivalents.
// Plugins are resolved through babel-preset-expo, which depends on them.
module.exports = function (api) {
  const platform = api.caller((c) => c && c.platform);
  api.cache.using(() => platform);
  const fromPreset = (name) => require.resolve(name, { paths: [require.resolve('babel-preset-expo')] });
  const loose = { loose: true };
  const legacyWeb = platform === 'web'
    ? [
        [fromPreset('@babel/plugin-transform-class-properties'), loose],
        [fromPreset('@babel/plugin-transform-logical-assignment-operators')],
        [fromPreset('@babel/plugin-transform-nullish-coalescing-operator'), loose],
        [fromPreset('@babel/plugin-transform-optional-chaining'), loose],
        [fromPreset('@babel/plugin-transform-optional-catch-binding')],
        [fromPreset('@babel/plugin-transform-object-rest-spread'), loose],
        [fromPreset('@babel/plugin-transform-async-generator-functions')],
        [fromPreset('@babel/plugin-transform-named-capturing-groups-regex')],
      ]
    : [];
  return { presets: ['babel-preset-expo'], plugins: legacyWeb };
};
