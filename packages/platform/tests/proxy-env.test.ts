import { describe, expect, it } from "vitest";

import { parseWindowsInternetSettingsProxyOutput, resolveSystemProxyEnv } from "../src/proxy-env.js";

const INTERNET_SETTINGS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const DUMPED_KEY_PATH = "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const SUBKEYS = ["5.0", "Cache", "Connections", "Zones"];

type RegistryValue = {
  name: string;
  type: string;
  data: string;
  /** `reg.exe` normally pads an empty value with its column gap; false drops it. */
  trailingGap?: boolean;
};

/** Realistic `reg query <key>` output: blank line, key path, values, then subkey paths. */
function internetSettingsKeyDump(
  values: readonly RegistryValue[],
  subkeys: readonly string[] = SUBKEYS,
): string {
  const lines = ["", DUMPED_KEY_PATH];
  for (const value of values) {
    const head = `    ${value.name}    ${value.type}`;
    lines.push(value.trailingGap === false ? head : `${head}    ${value.data}`);
  }
  if (subkeys.length > 0) {
    lines.push("");
    for (const subkey of subkeys) lines.push(`${DUMPED_KEY_PATH}\\${subkey}`);
  }
  lines.push("");
  return lines.join("\r\n");
}

const UNRELATED_VALUES: RegistryValue[] = [
  { name: "AutoDetect", type: "REG_DWORD", data: "0x1" },
  { name: "EnableAutoDial", type: "REG_DWORD", data: "0x0" },
  { name: "MigrateProxy", type: "REG_DWORD", data: "0x1" },
  { name: "User Agent", type: "REG_SZ", data: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
];

/**
 * Emulate `reg.exe` from a captured key dump, independently of how proxy-env
 * parses it: a `/v <name>` query prints only that value line and exits non-zero
 * (throws) when the value is absent, a bare key query prints the whole dump,
 * and a failing command throws for every invocation.
 */
function fakeRegQuery(dump: string | null): {
  runCommand: (command: string, args: string[]) => string;
  calls: string[][];
} {
  const calls: string[][] = [];
  const runCommand = (command: string, args: string[]): string => {
    calls.push([command, ...args]);
    if (command !== "reg") throw new Error(`unexpected command: ${command}`);
    if (dump == null) throw Object.assign(new Error("Command failed: reg.exe"), { status: 1 });
    const valueIndex = args.indexOf("/v");
    if (valueIndex === -1) return dump;
    const valueName = args[valueIndex + 1] ?? "";
    const line = dump
      .split(/\r?\n/)
      .find((candidate) => candidate.trim().split(/\s+/)[0] === valueName);
    if (line == null) {
      throw Object.assign(
        new Error("ERROR: The system was unable to find the specified registry key or value."),
        { status: 1 },
      );
    }
    return `\r\n${DUMPED_KEY_PATH}\r\n${line}\r\n`;
  };
  return { runCommand, calls };
}

/** The pre-change resolution: three per-value `reg query … /v <name>` calls. */
function legacyPerValueProxyEnv(dump: string | null): NodeJS.ProcessEnv {
  const reg = fakeRegQuery(dump);
  const queryValue = (valueName: string): string => {
    try {
      return reg.runCommand("reg", ["query", INTERNET_SETTINGS_KEY, "/v", valueName]);
    } catch {
      return "";
    }
  };
  return parseWindowsInternetSettingsProxyOutput({
    proxyEnable: queryValue("ProxyEnable"),
    proxyOverride: queryValue("ProxyOverride"),
    proxyServer: queryValue("ProxyServer"),
  });
}

type WindowsProxyState = { name: string; dump: string | null; expected: NodeJS.ProcessEnv };

const ENABLED_PER_PROTOCOL: NodeJS.ProcessEnv = {
  HTTP_PROXY: "http://10.0.0.2:8080",
  HTTPS_PROXY: "http://10.0.0.3:8443",
  ALL_PROXY: "socks5://10.0.0.4:1080",
  NO_PROXY: "localhost,<local>,127.0.0.1,[::1],.local,.corp",
  NODE_USE_ENV_PROXY: "1",
};

const WINDOWS_PROXY_STATES: WindowsProxyState[] = [
  {
    name: "an enabled per-protocol proxy",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "AutoConfigURL", type: "REG_SZ", data: "http://pac.corp.example/wpad.dat" },
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost;<local>;*.corp" },
      {
        name: "ProxyServer",
        type: "REG_SZ",
        data: "http=10.0.0.2:8080;https=10.0.0.3:8443;socks=10.0.0.4:1080",
      },
    ]),
    expected: ENABLED_PER_PROTOCOL,
  },
  {
    name: "an enabled shared endpoint",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "*.internal" },
      { name: "ProxyServer", type: "REG_SZ", data: "10.0.0.5:3128" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.5:3128",
      HTTPS_PROXY: "http://10.0.0.5:3128",
      NO_PROXY: ".internal,localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "a disabled proxy",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x0" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {},
  },
  {
    name: "a decimal ProxyEnable",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "1" },
      { name: "ProxyServer", type: "REG_SZ", data: "10.0.0.6:8080" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.6:8080",
      HTTPS_PROXY: "http://10.0.0.6:8080",
      NO_PROXY: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "a missing ProxyEnable",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {},
  },
  {
    name: "a missing ProxyServer",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost;<local>" },
    ]),
    expected: {},
  },
  {
    name: "a missing ProxyOverride",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.2:8080",
      NO_PROXY: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "an empty ProxyServer padded with its column gap",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost" },
      { name: "ProxyServer", type: "REG_SZ", data: "" },
    ]),
    expected: {},
  },
  {
    name: "an empty ProxyServer without its column gap",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost" },
      { name: "ProxyServer", type: "REG_SZ", data: "", trailingGap: false },
    ]),
    expected: {},
  },
  {
    name: "an empty ProxyOverride padded with its column gap",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.2:8080",
      NO_PROXY: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "an empty ProxyOverride without its column gap",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "", trailingGap: false },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.2:8080",
      NO_PROXY: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "an empty ProxyEnable",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_SZ", data: "" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {},
  },
  {
    name: "a wildcard bypass list",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "*;<local>" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.2:8080",
      NO_PROXY: "*",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "IPv6 proxy hosts and bypasses",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "::1;localhost" },
      {
        name: "ProxyServer",
        type: "REG_SZ",
        data: "http=::1:8080;https=2001:db8::10:8443;socks=fe80::1:1080",
      },
    ]),
    expected: {
      HTTP_PROXY: "http://[::1]:8080",
      HTTPS_PROXY: "http://[2001:db8::10]:8443",
      ALL_PROXY: "socks5://[fe80::1]:1080",
      NO_PROXY: "[::1],localhost,127.0.0.1",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "scheme-qualified proxy endpoints",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost;10.0.0.9" },
      {
        name: "ProxyServer",
        type: "REG_SZ",
        data: "http=http://user:pass@10.0.0.7:8080;https=https://10.0.0.8:8443",
      },
    ]),
    expected: {
      HTTP_PROXY: "http://user:pass@10.0.0.7:8080",
      HTTPS_PROXY: "https://10.0.0.8:8443",
      NO_PROXY: "localhost,10.0.0.9,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "value names that share a prefix with the proxy values",
    dump: internetSettingsKeyDump([
      ...UNRELATED_VALUES,
      { name: "ProxyEnableBackup", type: "REG_DWORD", data: "0x0" },
      { name: "ProxyServerBackup", type: "REG_SZ", data: "10.0.0.99:9999" },
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyServer", type: "REG_SZ", data: "10.0.0.5:3128" },
    ]),
    expected: {
      HTTP_PROXY: "http://10.0.0.5:3128",
      HTTPS_PROXY: "http://10.0.0.5:3128",
      NO_PROXY: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    },
  },
  {
    name: "localized error text",
    dump: "错误: 系统找不到指定的注册表项或值。\r\n",
    expected: {},
  },
  {
    name: "garbage output",
    dump: "reg: unexpected output\r\n???\r\n",
    expected: {},
  },
  {
    name: "empty output",
    dump: "",
    expected: {},
  },
  {
    name: "a failing reg.exe",
    dump: null,
    expected: {},
  },
];

describe("Windows system proxy resolution", () => {
  it("queries the Internet Settings key once per resolve", () => {
    const reg = fakeRegQuery(WINDOWS_PROXY_STATES[0].dump);

    const env = resolveSystemProxyEnv({ platform: "win32", runCommand: reg.runCommand });

    expect(env).toEqual(ENABLED_PER_PROTOCOL);
    expect(reg.calls).toEqual([["reg", "query", INTERNET_SETTINGS_KEY]]);
  });

  it("queries the Internet Settings key once per resolve without caching", () => {
    const dumps = [
      internetSettingsKeyDump([
        { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
        { name: "ProxyServer", type: "REG_SZ", data: "10.0.0.1:8001" },
      ]),
      internetSettingsKeyDump([
        { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
        { name: "ProxyServer", type: "REG_SZ", data: "10.0.0.1:8002" },
      ]),
    ];
    const calls: string[][] = [];
    const runCommand = (command: string, args: string[]): string => {
      calls.push([command, ...args]);
      return dumps[Math.min(calls.length - 1, dumps.length - 1)];
    };

    const first = resolveSystemProxyEnv({ platform: "win32", runCommand });
    const second = resolveSystemProxyEnv({ platform: "win32", runCommand });

    expect(calls).toEqual([
      ["reg", "query", INTERNET_SETTINGS_KEY],
      ["reg", "query", INTERNET_SETTINGS_KEY],
    ]);
    expect(first.HTTP_PROXY).toBe("http://10.0.0.1:8001");
    expect(second.HTTP_PROXY).toBe("http://10.0.0.1:8002");
  });

  for (const state of WINDOWS_PROXY_STATES) {
    it(`resolves ${state.name} from a single whole-key query`, () => {
      const reg = fakeRegQuery(state.dump);

      const env = resolveSystemProxyEnv({ platform: "win32", runCommand: reg.runCommand });

      expect(env).toEqual(state.expected);
      expect(env).toEqual(legacyPerValueProxyEnv(state.dump));
      expect(reg.calls).toHaveLength(1);
    });
  }

  it("reads an empty registry value as unset in whole-key output", () => {
    const emptyProxyServer = internetSettingsKeyDump([
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "localhost" },
      { name: "ProxyServer", type: "REG_SZ", data: "" },
    ]);
    const emptyProxyOverride = internetSettingsKeyDump([
      { name: "ProxyEnable", type: "REG_DWORD", data: "0x1" },
      { name: "ProxyOverride", type: "REG_SZ", data: "" },
      { name: "ProxyServer", type: "REG_SZ", data: "http=10.0.0.2:8080" },
    ]);

    expect(
      parseWindowsInternetSettingsProxyOutput({
        proxyEnable: emptyProxyServer,
        proxyServer: emptyProxyServer,
        proxyOverride: emptyProxyServer,
      }),
    ).toEqual({});
    expect(
      parseWindowsInternetSettingsProxyOutput({
        proxyEnable: emptyProxyOverride,
        proxyServer: emptyProxyOverride,
        proxyOverride: emptyProxyOverride,
      }).NO_PROXY,
    ).toBe("localhost,127.0.0.1,[::1]");
  });
});
