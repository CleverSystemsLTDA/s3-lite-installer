const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  UPDATE_CHANNEL_FILENAME,
  CHANNELS_V2,
  CHANNELS_V3,
  detectLine,
  parseChannelFileContent,
  resolveUpdateChannel,
} = require("../src/update-channel");

function createMockLogger() {
  const info = [];
  const warn = [];
  return {
    info(msg) {
      info.push(msg);
    },
    warn(msg) {
      warn.push(msg);
    },
    messages: { info, warn },
  };
}

function withTempFile(content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "s3lite-channel-"));
  const filePath = path.join(dir, UPDATE_CHANNEL_FILENAME);
  if (content !== null) {
    fs.writeFileSync(filePath, content, "utf8");
  }
  try {
    return fn(filePath, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("parseChannelFileContent strips BOM, handles CRLF/LF, skips blanks and # comments, lowercases first value", () => {
  assert.deepEqual(
    parseChannelFileContent("\uFEFF\r\n  # comentario 1\r\n\r\n  V3Beta  \r\n# comentario 2\r\nv3\r\n"),
    { raw: "V3Beta", normalized: "v3beta" }
  );
  assert.deepEqual(parseChannelFileContent("latest\n"), {
    raw: "latest",
    normalized: "latest",
  });
  assert.equal(parseChannelFileContent(""), null);
  assert.equal(parseChannelFileContent("\uFEFF  \r\n# apenas comentario\n  \t "), null);
});

test("detectLine infers 3.x / 2.x from currentVersion and falls back to defaultChannel", () => {
  assert.equal(detectLine("3.2.0-v3beta", "latest"), "3.x");
  assert.equal(detectLine("3.0.0-test", "test"), "3.x");
  assert.equal(detectLine("2.16.4-latest", "v3beta"), "2.x");
  assert.equal(detectLine("2.16.4-alpha", "alpha"), "2.x");
  assert.equal(detectLine(null, "v3beta"), "3.x");
  assert.equal(detectLine("invalid", "latest"), "2.x");
  assert.equal(detectLine("", "beta"), "2.x");
  assert.equal(detectLine(undefined, "v3"), "3.x");
});

test("missing file (ENOENT) uses build default silently with info log and no warnings", () => {
  withTempFile(null, (filePath) => {
    const logger = createMockLogger();
    const res = resolveUpdateChannel({
      filePath,
      defaultChannel: "v3alpha",
      currentVersion: "3.2.0-v3alpha",
      logger,
    });

    assert.deepEqual(res, {
      channel: "v3alpha",
      source: "default",
      line: "3.x",
      reason: "missing",
    });
    assert.equal(logger.messages.warn.length, 0);
    assert.deepEqual(logger.messages.info, [
      "Channel: v3alpha (padrão do instalador)",
    ]);
  });
});

test("empty or comments-only file logs warn and falls back to build default", () => {
  withTempFile("\uFEFF\r\n# comentario\r\n   \r\n", (filePath) => {
    const logger = createMockLogger();
    const res = resolveUpdateChannel({
      filePath,
      defaultChannel: "v3beta",
      currentVersion: "3.2.0-v3beta",
      logger,
    });

    assert.equal(res.channel, "v3beta");
    assert.equal(res.source, "default");
    assert.equal(res.reason, "empty");
    assert.equal(logger.messages.warn.length, 1);
    assert.match(logger.messages.warn[0], /vazio/i);
    assert.deepEqual(logger.messages.info, [
      "Channel: v3beta (padrão do instalador)",
    ]);
  });
});

test("unreadable file (non-ENOENT fs error) logs warn and falls back without throwing", () => {
  const logger = createMockLogger();
  const fakeFs = {
    readFileSync() {
      const err = new Error("Permission denied");
      err.code = "EACCES";
      throw err;
    },
  };

  const res = resolveUpdateChannel({
    filePath: "C:\\s3lite\\update-channel.txt",
    defaultChannel: "v3",
    currentVersion: "3.1.0-v3",
    logger,
    fsModule: fakeFs,
  });

  assert.equal(res.channel, "v3");
  assert.equal(res.source, "default");
  assert.equal(res.reason, "read-error");
  assert.equal(logger.messages.warn.length, 1);
  assert.match(logger.messages.warn[0], /EACCES/);
  assert.deepEqual(logger.messages.info, [
    "Channel: v3 (padrão do instalador)",
  ]);
});

test("unknown channel value logs warn and falls back to build default", () => {
  for (const invalid of ["nightly", "v3-beta", "v2alpha", "v3 # inline"]) {
    withTempFile(invalid, (filePath) => {
      const logger = createMockLogger();
      const res = resolveUpdateChannel({
        filePath,
        defaultChannel: "v3alpha",
        currentVersion: "3.2.0-v3alpha",
        logger,
      });

      assert.equal(res.channel, "v3alpha");
      assert.equal(res.source, "default");
      assert.equal(res.reason, "invalid");
      assert.equal(logger.messages.warn.length, 1);
      assert.match(logger.messages.warn[0], /Canal inválido/i);
    });
  }
});

test("3.x line allows v3alpha, v3beta, v3, test (case-insensitive, BOM/CRLF/comments)", () => {
  for (const ch of CHANNELS_V3) {
    withTempFile(`\uFEFF# troca de canal\r\n  ${ch.toUpperCase()}  \r\n`, (filePath) => {
      const logger = createMockLogger();
      const res = resolveUpdateChannel({
        filePath,
        defaultChannel: "v3alpha",
        currentVersion: "3.2.0-v3alpha",
        logger,
      });

      assert.deepEqual(res, {
        channel: ch,
        source: "file",
        line: "3.x",
        reason: null,
      });
      assert.equal(logger.messages.warn.length, 0);
      assert.deepEqual(logger.messages.info, [
        `Channel: ${ch} (sobrescrito por update-channel.txt; padrão: v3alpha)`,
      ]);
    });
  }
});

test("3.x line rejects 2.x channels (alpha, beta, latest) with cross-line warning", () => {
  for (const ch of CHANNELS_V2) {
    withTempFile(ch, (filePath) => {
      const logger = createMockLogger();
      const res = resolveUpdateChannel({
        filePath,
        defaultChannel: "v3beta",
        currentVersion: "3.2.0-v3beta",
        logger,
      });

      assert.equal(res.channel, "v3beta");
      assert.equal(res.source, "default");
      assert.equal(res.line, "3.x");
      assert.equal(res.reason, "cross-line");
      assert.equal(logger.messages.warn.length, 1);
      assert.match(logger.messages.warn[0], /bloqueada/i);
    });
  }
});

test("2.x line allows alpha, beta, latest and rejects 3.x channels + test", () => {
  for (const ch of CHANNELS_V2) {
    withTempFile(`  ${ch.toUpperCase()} `, (filePath) => {
      const logger = createMockLogger();
      const res = resolveUpdateChannel({
        filePath,
        defaultChannel: "latest",
        currentVersion: "2.16.4-latest",
        logger,
      });

      assert.deepEqual(res, {
        channel: ch,
        source: "file",
        line: "2.x",
        reason: null,
      });
      assert.equal(logger.messages.warn.length, 0);
    });
  }

  for (const ch of CHANNELS_V3) {
    withTempFile(ch, (filePath) => {
      const logger = createMockLogger();
      const res = resolveUpdateChannel({
        filePath,
        defaultChannel: "latest",
        currentVersion: "2.16.4-latest",
        logger,
      });

      assert.equal(res.channel, "latest");
      assert.equal(res.source, "default");
      assert.equal(res.line, "2.x");
      assert.equal(res.reason, "cross-line");
      assert.equal(logger.messages.warn.length, 1);
      assert.match(logger.messages.warn[0], /bloqueada/i);
    });
  }
});

test("regression: src/main.js stays compatible with release.ps1 regex and sets allowDowngrade=false after final channel write", () => {
  const mainPath = path.join(__dirname, "..", "src", "main.js");
  const mainSource = fs.readFileSync(mainPath, "utf8");

  // Exact regex used by C:\git\s3-lite\scripts\release.ps1
  const releasePs1Regex = /autoUpdater\.channel\s*=\s*"[^"]*"/g;
  const literalMatches = [...mainSource.matchAll(releasePs1Regex)];
  assert.equal(
    literalMatches.length,
    1,
    "src/main.js must contain exactly one double-quoted autoUpdater.channel literal for release.ps1"
  );

  // Simulate release.ps1 replacing the literal with a new channel
  const simulated = mainSource.replace(
    /autoUpdater\.channel\s*=\s*"[^"]*"/,
    'autoUpdater.channel = "v3beta"'
  );
  assert.match(simulated, /autoUpdater\.channel = "v3beta"/);
  assert.match(simulated, /autoUpdater\.channel = channelResolution\.channel;/);

  // allowDowngrade = false MUST appear AFTER the last autoUpdater.channel assignment
  const allChannelWrites = [...mainSource.matchAll(/autoUpdater\.channel\s*=/g)];
  assert.ok(allChannelWrites.length >= 2, "expected default literal + resolved channel write");
  const lastChannelWriteIdx = allChannelWrites[allChannelWrites.length - 1].index;

  const allowDowngradeFalseIdx = mainSource.lastIndexOf("autoUpdater.allowDowngrade = false");
  assert.ok(allowDowngradeFalseIdx > -1, "autoUpdater.allowDowngrade = false must exist");
  assert.ok(
    allowDowngradeFalseIdx > lastChannelWriteIdx,
    "autoUpdater.allowDowngrade = false must come AFTER the final autoUpdater.channel assignment"
  );

  assert.equal(
    /autoUpdater\.allowDowngrade\s*=\s*true/.test(mainSource),
    false,
    "src/main.js must never set autoUpdater.allowDowngrade = true"
  );
});

test("regression: package.json packages src/ and excludes test/ and update-channel.txt", () => {
  const pkgPath = path.join(__dirname, "..", "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

  assert.equal(pkg.scripts.test, "node --test");
  assert.deepEqual(pkg.build.files, ["src/**/*"]);

  const extraFilesJson = JSON.stringify(pkg.build.extraFiles || []);
  assert.equal(
    extraFilesJson.includes(UPDATE_CHANNEL_FILENAME),
    false,
    "update-channel.txt must NOT be bundled in extraFiles"
  );
});
