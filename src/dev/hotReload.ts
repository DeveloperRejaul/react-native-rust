import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../react-native-rust-lib';

/**
 * A debug app that has called into this project's Rust code at least once, on a booted iOS
 * simulator or a connected Android device. The generated C++ (`rnrsAnnounceApp`) writes an `app`
 * file into the app's private storage; finding that file is how the watcher discovers apps, so
 * no bundle identifier needs to be configured.
 */
export interface HotApp {
  platform: 'ios' | 'android';
  /** Name shown in watcher output. */
  label: string;
  /** The Rust target triple the app is running as. */
  target: string;
  /** The ABI fingerprint compiled into the app's C++ glue. */
  abi: string;
  /** Copies a library into the app under `name` and makes it current. Throws on failure. */
  install: (libraryPath: string, name: string) => void;
}

const androidAbis: Record<string, string> = {
  'aarch64-linux-android': 'arm64-v8a',
  'armv7-linux-androideabi': 'armeabi-v7a',
  'i686-linux-android': 'x86',
  'x86_64-linux-android': 'x86_64',
};
const iosTargets = ['aarch64-apple-ios-sim', 'x86_64-apple-ios'];

/** Parses an `app` file, or returns `null` if it is malformed or belongs to a different project. */
export function parseAnnouncement(text: string, cppSourcePath: string): { target: string; abi: string } | null {
  const [target, abi, sourcePath] = text.split(/\r?\n/).map((line) => line.trim());
  if (!sourcePath || !/^0x[0-9a-f]{16}$/.test(abi) || !(androidAbis[target] || iosTargets.includes(target))) return null;
  try {
    // The compiler may have reached the file through a node_modules symlink.
    if (fs.realpathSync(sourcePath) !== fs.realpathSync(cppSourcePath)) return null;
  } catch {
    return null;
  }
  return { target, abi };
}

/** Makes `libraryPath` the current library in a hot reload directory on this machine. */
export function installLocally(directory: string, libraryPath: string, name: string): void {
  fs.copyFileSync(libraryPath, path.join(directory, name));
  // Renamed into place so the app never reads a partial name.
  fs.writeFileSync(path.join(directory, 'current.tmp'), `${name}\n`);
  fs.renameSync(path.join(directory, 'current.tmp'), path.join(directory, 'current'));
  for (const entry of fs.readdirSync(directory)) {
    // Unlinking a library the app still has loaded is safe: its mapping stays valid.
    if (/^lib-\d+\.\w+$/.test(entry) && entry !== name) fs.rmSync(path.join(directory, entry), { force: true });
  }
}

function findIosApps(crate: string, cppSourcePath: string): HotApp[] {
  if (process.platform !== 'darwin') return [];
  const listed = run('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']);
  if (!listed.ok) return [];
  const apps: HotApp[] = [];
  try {
    const devices = Object.values((JSON.parse(listed.output || '{}').devices || {}) as Record<string, { name: string; dataPath: string }[]>).flat();
    for (const device of devices) {
      const containers = path.join(device.dataPath, 'Containers', 'Data', 'Application');
      if (!fs.existsSync(containers)) continue;
      for (const container of fs.readdirSync(containers)) {
        const directory = path.join(containers, container, 'Library', 'Caches', 'react-native-rust', crate);
        const file = path.join(directory, 'app');
        if (!fs.existsSync(file)) continue;
        const announced = parseAnnouncement(fs.readFileSync(file, 'utf8'), cppSourcePath);
        if (!announced) continue;
        apps.push({
          platform: 'ios',
          label: device.name,
          ...announced,
          install: (libraryPath, name) => installLocally(directory, libraryPath, name),
        });
      }
    }
  } catch {
    return apps;
  }
  return apps;
}

/** Locates `adb` in the configured or default Android SDK, falling back to `PATH`. */
function adbPath(): string {
  const sdks = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
  ];
  const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const found = sdks.filter(Boolean).map((sdk) => path.join(sdk as string, 'platform-tools', executable)).find((file) => fs.existsSync(file));
  return found || 'adb';
}

function findAndroidApps(crate: string, cppSourcePath: string): HotApp[] {
  const adb = adbPath();
  const listed = run(adb, ['devices']);
  if (!listed.ok) return [];
  const serials = (listed.output || '').split('\n').map((line) => line.trim().split(/\s+/)).filter(([, state]) => state === 'device').map(([serial]) => serial);
  const directory = `files/react-native-rust/${crate}`;
  return serials.flatMap((serial) => {
    // run-as only works for debuggable packages, which are the only ones that can hot-reload.
    const script = `for p in $(pm list packages -3 | cut -d: -f2); do a=$(run-as $p cat ${directory}/app 2>/dev/null) && echo "== $p" && echo "$a"; done; true`;
    const result = run(adb, ['-s', serial, 'shell', script]);
    if (!result.ok) return [];
    return (result.output || '').split(/^== /m).slice(1).flatMap((block): HotApp[] => {
      const newline = block.indexOf('\n');
      const packageId = block.slice(0, newline).trim();
      const announced = parseAnnouncement(block.slice(newline + 1), cppSourcePath);
      if (!announced || !/^[\w.]+$/.test(packageId)) return [];
      return [{
        platform: 'android',
        label: `${packageId} on ${serial}`,
        ...announced,
        install: (libraryPath, name) => {
          const staged = `/data/local/tmp/react-native-rust-${crate}-${name}`;
          const push = run(adb, ['-s', serial, 'push', libraryPath, staged]);
          if (!push.ok) throw new Error(push.message);
          const steps = [
            `cd ${directory}`,
            `cp ${staged} ${name}`,
            // Newer Android versions refuse to load writable native libraries.
            `chmod 500 ${name}`,
            `echo ${name} > current.tmp`,
            'mv current.tmp current',
            `for f in lib-*; do [ "$f" = ${name} ] || rm -f "$f"; done`,
          ].join(' && ');
          const copy = run(adb, ['-s', serial, 'shell', `chmod 644 ${staged}; run-as ${packageId} sh -c '${steps}'; s=$?; rm -f ${staged}; exit $s`]);
          if (!copy.ok) throw new Error(copy.message);
        },
      }];
    });
  });
}

/** Finds every debug app built from this project on a booted simulator or connected device. */
export function findHotApps(crateName: string, cppSourcePath: string): HotApp[] {
  const crate = crateName.replace(/[^a-zA-Z0-9_]/g, '_');
  return [...findIosApps(crate, cppSourcePath), ...findAndroidApps(crate, cppSourcePath)];
}

/** Builds the crate as a debug dynamic library for `target`; returns its path, or `null` if the build failed. */
export function buildHotLibrary(rustRoot: string, crateName: string, target: string, buildTime: number): string | null {
  const env = {
    RNRS_BUILD_TIME: String(buildTime),
    // Debug info makes the library many times larger, which slows every copy to a device.
    CARGO_PROFILE_DEV_DEBUG: '0',
  };
  const abi = androidAbis[target];
  const result = abi
    ? run('cargo', ['ndk', '-t', abi, 'build', '--lib'], { inherit: true, cwd: rustRoot, env })
    : run('cargo', ['build', '--lib', '--target', target], { inherit: true, cwd: rustRoot, env });
  if (!result.ok) return null;
  const fileName = `lib${crateName.replace(/-/g, '_')}.${abi ? 'so' : 'dylib'}`;
  const libraryPath = path.join(rustRoot, 'target', target, 'debug', fileName);
  return fs.existsSync(libraryPath) ? libraryPath : null;
}
