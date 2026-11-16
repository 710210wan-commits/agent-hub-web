import { describe, expect, it } from "vitest";

import {
  KB_UPLOAD_ACCEPT,
  KB_UPLOAD_ALLOWED_EXTENSIONS,
  KB_UPLOAD_FORMAT_LABEL,
  KB_UPLOAD_MAX_BYTES,
  splitKbUploadFiles,
} from "./upload-formats";

function makeFile(name: string, size = 8): File {
  const file = new File(["x"], name);
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("KB_UPLOAD_ALLOWED_EXTENSIONS（与 xiaozhi 解析器清单对齐）", () => {
  it("包含 xiaozhi 支持的全部 18 种格式", () => {
    expect([...KB_UPLOAD_ALLOWED_EXTENSIONS].sort()).toEqual(
      [
        "bmp",
        "csv",
        "docx",
        "htm",
        "html",
        "jpeg",
        "jpg",
        "json",
        "md",
        "pdf",
        "png",
        "pptx",
        "tif",
        "tiff",
        "txt",
        "xls",
        "xlsx",
        "zip",
      ].sort(),
    );
  });

  it("accept 字符串覆盖全部 18 种扩展名", () => {
    for (const ext of KB_UPLOAD_ALLOWED_EXTENSIONS) {
      expect(KB_UPLOAD_ACCEPT).toContain(`.${ext}`);
    }
  });

  it("展示文案按类别分组", () => {
    expect(KB_UPLOAD_FORMAT_LABEL).toContain("文档");
    expect(KB_UPLOAD_FORMAT_LABEL).toContain("图片");
    expect(KB_UPLOAD_FORMAT_LABEL).toContain("压缩包");
    expect(KB_UPLOAD_FORMAT_LABEL).toContain("xlsx");
  });
});

describe("splitKbUploadFiles（上传前校验分流）", () => {
  it.each([
    "a.txt",
    "a.md",
    "a.docx",
    "a.pdf",
    "a.pptx",
    "a.xls",
    "a.xlsx",
    "a.csv",
    "a.html",
    "a.htm",
    "a.json",
    "a.jpg",
    "a.jpeg",
    "a.png",
    "a.bmp",
    "a.tif",
    "a.tiff",
    "a.zip",
  ])("接受支持的格式：%s", (name) => {
    const { accepted, rejected } = splitKbUploadFiles([makeFile(name)]);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(0);
  });

  it("大写扩展名同样接受", () => {
    const { accepted, rejected } = splitKbUploadFiles([
      makeFile("REPORT.PDF"),
      makeFile("表.XLSX"),
    ]);
    expect(accepted).toHaveLength(2);
    expect(rejected).toHaveLength(0);
  });

  it.each(["a.exe", "a.doc", "a.ppt", "a.gif", "无扩展名"])(
    "拒绝不支持的格式：%s",
    (name) => {
      const { accepted, rejected } = splitKbUploadFiles([makeFile(name)]);
      expect(accepted).toHaveLength(0);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toContain(name);
      expect(rejected[0]).toContain("格式不支持");
    },
  );

  it("超过大小上限的文件被拒绝", () => {
    const { accepted, rejected } = splitKbUploadFiles([
      makeFile("big.pdf", KB_UPLOAD_MAX_BYTES + 1),
    ]);
    expect(accepted).toHaveLength(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toContain("超过 100MB");
  });

  it("大小刚好等于上限的文件接受", () => {
    const { accepted } = splitKbUploadFiles([
      makeFile("ok.pdf", KB_UPLOAD_MAX_BYTES),
    ]);
    expect(accepted).toHaveLength(1);
  });

  it("混合文件正确分流并汇总原因", () => {
    const { accepted, rejected } = splitKbUploadFiles([
      makeFile("ok.xlsx"),
      makeFile("bad.exe"),
      makeFile("big.pdf", KB_UPLOAD_MAX_BYTES + 1),
      makeFile("ok2.png"),
    ]);
    expect(accepted.map((f) => f.name)).toEqual(["ok.xlsx", "ok2.png"]);
    expect(rejected).toHaveLength(2);
  });
});
