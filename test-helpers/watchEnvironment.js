const fs = require('node:fs');
const path = require('node:path');

/**
 * Environment for a watcher under test: `binDirectory` (which holds a fake `cargo`) comes first in
 * PATH, and `adb` and `xcrun` always fail. Otherwise each build would query the real simulators and
 * devices of this machine, which is slow and makes the result depend on them.
 */
function watchEnvironment(binDirectory) {
  const sdk = path.join(binDirectory, 'android-sdk');
  fs.mkdirSync(path.join(sdk, 'platform-tools'), { recursive: true });
  for (const file of [path.join(binDirectory, 'xcrun'), path.join(sdk, 'platform-tools', 'adb')]) {
    fs.symlinkSync('/usr/bin/false', file);
  }
  return { ...process.env, ANDROID_HOME: sdk, PATH: `${binDirectory}${path.delimiter}${process.env.PATH}` };
}

module.exports = { watchEnvironment };
