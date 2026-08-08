import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const sourcePath = fileURLToPath(new URL("./CodexQuota.js", import.meta.url));
const source = readFileSync(sourcePath, "utf8");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

class MockNode {
  constructor(kind) {
    this.kind = kind;
    this.children = [];
  }

  addStack() {
    const stack = new MockNode("stack");
    this.children.push(stack);
    return stack;
  }

  addText(text) {
    const node = new MockNode("text");
    node.text = String(text);
    this.children.push(node);
    return node;
  }

  addImage(image) {
    const node = new MockNode("image");
    node.image = image;
    this.children.push(node);
    return node;
  }

  addSpacer(length) {
    const node = new MockNode("spacer");
    node.length = length;
    this.children.push(node);
    return node;
  }

  setPadding(...padding) {
    this.padding = padding;
  }

  layoutHorizontally() {
    this.layout = "horizontal";
  }

  layoutVertically() {
    this.layout = "vertical";
  }

  centerAlignContent() {
    this.alignment = "center";
  }
}

class MockListWidget extends MockNode {
  constructor() {
    super("widget");
  }
}

class MockColor {
  constructor(hex, alpha = 1) {
    this.hex = String(hex).replace(/^#/, "").toUpperCase();
    this.alpha = alpha;
  }
}

class MockGradient {}
class MockSize {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }
}
class MockFont {
  constructor(name, size) {
    this.name = name;
    this.size = size;
  }

  static semiboldSystemFont(size) {
    return new MockFont("system-semibold", size);
  }

  static mediumSystemFont(size) {
    return new MockFont("system-medium", size);
  }

  static boldSystemFont(size) {
    return new MockFont("system-bold", size);
  }

  static systemFont(size) {
    return new MockFont("system", size);
  }
}
class MockDateFormatter {
  useShortDateStyle() {}
  useShortTimeStyle() {}

  string() {
    return "08/08 12:34";
  }
}

const sampleData = {
  collectedAt: new Date().toISOString(),
  ageSeconds: 60,
  account: { planType: "Plus" },
  summary: { remainingPercent: 42 },
  limits: [
    {
      limitId: "codex",
      limitName: "Codex",
      windows: [
        {
          kind: "primary",
          remainingPercent: 42,
          windowDurationMins: 300,
          resetsAt: Math.floor(Date.now() / 1000) + 6 * 86_400 + 19 * 3_600,
        },
        {
          kind: "secondary",
          remainingPercent: 85,
          windowDurationMins: 10080,
          resetsAt: Math.floor(Date.now() / 1000) + 86400,
        },
      ],
    },
  ],
};

async function render(family) {
  const state = { widget: null };
  const config = { runsInWidget: true, runsInApp: false, widgetFamily: family };
  const globals = {
    config,
    FileManager: {
      local() {
        return {
          documentsDirectory: () => "/tmp",
          joinPath: (directory, file) => `${directory}/${file}`,
          fileExists: () => false,
          writeString() {},
          readString() {
            return "";
          },
        };
      },
    },
    Keychain: {
      contains: () => true,
      get: () => "test-token",
      remove() {},
      set() {},
    },
    Request: class {
      constructor() {
        this.response = { statusCode: 200 };
        this.headers = {};
      }

      async loadJSON() {
        return sampleData;
      }
    },
    ListWidget: MockListWidget,
    Color: MockColor,
    LinearGradient: MockGradient,
    Size: MockSize,
    Font: MockFont,
    SFSymbol: {
      named: (name) => ({ image: name }),
    },
    DateFormatter: MockDateFormatter,
    Script: {
      setWidget(widget) {
        state.widget = widget;
      },
      complete() {},
    },
    Alert: class {},
  };

  const names = Object.keys(globals);
  const values = Object.values(globals);
  const run = new AsyncFunction(...names, source);
  await run(...values);
  assert.ok(state.widget, `${family} render did not set a widget`);
  return state.widget;
}

function walk(node) {
  return [node, ...(node.children ?? []).flatMap(walk)];
}

const medium = await render("medium");
assert.equal(medium.backgroundColor.hex, "FFFFFF");
assert.equal(medium.backgroundGradient, undefined);
assert.ok(walk(medium).some((node) => node.backgroundColor?.hex === "F8FAFF"));
assert.ok(walk(medium).some((node) => node.borderColor?.hex === "D8E0F2"));

const small = await render("small");
assert.equal(small.backgroundColor.hex, "FFFFFF");
assert.equal(small.backgroundGradient, undefined);
const smallSurfaceCards = walk(small).filter((node) => node.backgroundColor?.hex === "101A33");
assert.equal(smallSurfaceCards.length, 0, "small widget should not add a second surface card");
const smallResetPanels = walk(small).filter((node) => node.backgroundColor?.hex === "18244B");
assert.equal(smallResetPanels.length, 0, "small widget reset details should not be boxed");
assert.ok(walk(small).some((node) => node.backgroundColor?.hex === "5B6EE1"));
assert.ok(walk(small).some((node) => node.textColor?.hex === "5B6EE1"));
assert.equal(walk(small).some((node) => node.backgroundColor?.hex === "D97757"), false);
assert.equal(walk(small).some((node) => node.textColor?.hex === "D97757"), false);
assert.ok(walk(small).some((node) => node.backgroundColor?.hex === "000000"));
assert.ok(walk(medium).some((node) => node.backgroundColor?.hex === "000000"));
assert.ok(walk(small).some((node) => node.text === ">_"));
assert.ok(walk(medium).some((node) => node.text === ">_"));
assert.equal(walk(small).some((node) => node.text === ">"), false);
assert.equal(walk(medium).some((node) => node.text === ">"), false);
assert.equal(walk(small).some((node) => node.image === "terminal.fill"), false);
assert.equal(walk(medium).some((node) => node.image === "terminal.fill"), false);
assert.ok(walk(small).some((node) => node.text === "42%"));
assert.ok(walk(small).some((node) => node.text === "Weekly"));
assert.ok(walk(small).some((node) => node.text === "CODEX"));
assert.ok(walk(small).some((node) => node.text === "下次重置"));
assert.ok(walk(small).some((node) => node.text === "6天19時"));
const resetRow = walk(small).find((node) =>
  node.kind === "stack" &&
  node.layout === "vertical" &&
  node.children?.some((child) => child.text === "08/08 12:34"),
);
assert.ok(resetRow, "small reset row should contain the reset date");
const dateIndex = resetRow.children.findIndex((child) => child.text === "08/08 12:34");
const countdownIndex = resetRow.children.findIndex((child) => child.text === "6天19時");
assert.ok(countdownIndex > dateIndex, "countdown should be below the reset date");

console.log("widget mock checks passed");
