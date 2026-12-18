/**
 * 知识库文档上传的格式与大小限制。
 * 格式清单与 xiaozhi 解析器 SUPPORTED_FILE_EXTENSIONS（parser/unified.py）对齐，
 * 共 18 种；DSI 桥接层不做类型过滤，仅限制单文件 100MB。
 */

/** 允许上传的扩展名（不含点，全小写） */
export const KB_UPLOAD_ALLOWED_EXTENSIONS = [
  "txt",
  "md",
  "docx",
  "pdf",
  "pptx",
  "xls",
  "xlsx",
  "csv",
  "html",
  "htm",
  "json",
  "jpg",
  "jpeg",
  "png",
  "bmp",
  "tif",
  "tiff",
  "zip",
] as const;

/** 单文件大小上限：100MB（与 xiaozhi 上传接口上限一致） */
export const KB_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

/** 文件选择框 accept 属性值 */
export const KB_UPLOAD_ACCEPT = KB_UPLOAD_ALLOWED_EXTENSIONS.map(
  (ext) => `.${ext}`,
).join(",");

/** 页面展示用的分组格式文案（18 种平铺过长，按类别分组） */
export const KB_UPLOAD_FORMAT_LABEL =
  "文档（txt、md、docx、pdf、pptx、xls、xlsx、csv、html、htm、json）、图片（jpg、jpeg、png、bmp、tif、tiff）、压缩包（zip）";

export interface KbUploadSplitResult {
  accepted: File[];
  rejected: string[];
}

/**
 * 上传前校验分流：扩展名（大小写不敏感）+ 单文件大小上限。
 * 不合规文件跳过并汇总原因，合规文件保持原有顺序。
 */
export function splitKbUploadFiles(files: File[]): KbUploadSplitResult {
  const accepted: File[] = [];
  const rejected: string[] = [];
  for (const file of files) {
    const extension = file.name.toLowerCase().split(".").pop() ?? "";
    if (
      !(KB_UPLOAD_ALLOWED_EXTENSIONS as readonly string[]).includes(extension)
    ) {
      rejected.push(`${file.name}（格式不支持）`);
      continue;
    }
    if (file.size > KB_UPLOAD_MAX_BYTES) {
      rejected.push(`${file.name}（超过 100MB）`);
      continue;
    }
    accepted.push(file);
  }
  return { accepted, rejected };
}
