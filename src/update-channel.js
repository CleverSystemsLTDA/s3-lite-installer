const fs = require("fs");

const UPDATE_CHANNEL_FILENAME = "update-channel.txt";
const CHANNELS_V2 = Object.freeze(["alpha", "beta", "latest"]);
const CHANNELS_V3 = Object.freeze(["v3alpha", "v3beta", "v3", "test"]);
const ALL_CHANNELS = Object.freeze([...CHANNELS_V2, ...CHANNELS_V3]);

const NOOP_LOGGER = {
  info() {},
  warn() {},
};

function detectLine(currentVersion, defaultChannel) {
  if (typeof currentVersion === "string") {
    const match = /^\s*v?(\d+)\.\d+\.\d+/.exec(currentVersion);
    if (match) {
      const major = Number(match[1]);
      return major >= 3 ? "3.x" : "2.x";
    }
  }

  const normalizedDefault =
    typeof defaultChannel === "string" ? defaultChannel.trim().toLowerCase() : "";
  if (CHANNELS_V2.includes(normalizedDefault)) {
    return "2.x";
  }

  return "3.x";
}

function getAllowedChannelsForLine(line) {
  return line === "2.x" ? CHANNELS_V2 : CHANNELS_V3;
}

function parseChannelFileContent(content) {
  if (typeof content !== "string") {
    return null;
  }

  const withoutBom = content.replace(/^\uFEFF/, "");
  const lines = withoutBom.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    return {
      raw: trimmed,
      normalized: trimmed.toLowerCase(),
    };
  }

  return null;
}

function resolveUpdateChannel({
  filePath,
  defaultChannel,
  currentVersion,
  logger = NOOP_LOGGER,
  fsModule = fs,
}) {
  const log = logger || NOOP_LOGGER;
  const fallbackChannel =
    typeof defaultChannel === "string" ? defaultChannel.trim() : "";
  const line = detectLine(currentVersion, fallbackChannel);
  const allowedChannels = getAllowedChannelsForLine(line);

  let rawContent;
  try {
    rawContent = fsModule.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") {
      log.info(`Channel: ${fallbackChannel} (padrão do instalador)`);
      return {
        channel: fallbackChannel,
        source: "default",
        line,
        reason: "missing",
      };
    }

    const detail = (error && (error.code || error.message)) || String(error);
    log.warn(
      `Erro ao ler ${UPDATE_CHANNEL_FILENAME} (${detail}); usando padrão "${fallbackChannel}"`
    );
    log.info(`Channel: ${fallbackChannel} (padrão do instalador)`);
    return {
      channel: fallbackChannel,
      source: "default",
      line,
      reason: "read-error",
    };
  }

  const parsed = parseChannelFileContent(rawContent);
  if (!parsed) {
    log.warn(
      `${UPDATE_CHANNEL_FILENAME} está vazio; usando padrão "${fallbackChannel}"`
    );
    log.info(`Channel: ${fallbackChannel} (padrão do instalador)`);
    return {
      channel: fallbackChannel,
      source: "default",
      line,
      reason: "empty",
    };
  }

  if (!ALL_CHANNELS.includes(parsed.normalized)) {
    log.warn(
      `Canal inválido em ${UPDATE_CHANNEL_FILENAME}: "${parsed.raw}" (permitidos na linha ${line}: ${allowedChannels.join(", ")}); usando padrão "${fallbackChannel}"`
    );
    log.info(`Channel: ${fallbackChannel} (padrão do instalador)`);
    return {
      channel: fallbackChannel,
      source: "default",
      line,
      reason: "invalid",
    };
  }

  if (!allowedChannels.includes(parsed.normalized)) {
    log.warn(
      `Canal "${parsed.normalized}" em ${UPDATE_CHANNEL_FILENAME} não é permitido na linha ${line} (permitidos: ${allowedChannels.join(", ")}); troca entre linhas 2.x e 3.x bloqueada, usando padrão "${fallbackChannel}"`
    );
    log.info(`Channel: ${fallbackChannel} (padrão do instalador)`);
    return {
      channel: fallbackChannel,
      source: "default",
      line,
      reason: "cross-line",
    };
  }

  log.info(
    `Channel: ${parsed.normalized} (sobrescrito por ${UPDATE_CHANNEL_FILENAME}; padrão: ${fallbackChannel})`
  );
  return {
    channel: parsed.normalized,
    source: "file",
    line,
    reason: null,
  };
}

module.exports = {
  UPDATE_CHANNEL_FILENAME,
  CHANNELS_V2,
  CHANNELS_V3,
  ALL_CHANNELS,
  detectLine,
  getAllowedChannelsForLine,
  parseChannelFileContent,
  resolveUpdateChannel,
};
