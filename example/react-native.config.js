module.exports = {
  dependencies: {
    // The native code react-native-rust generates from rust/index.ts.
    'rust-app-native-module': { root: require('path').join(__dirname, 'rust/build/native') },
  },
};
