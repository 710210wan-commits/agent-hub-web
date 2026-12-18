import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GlobalAuthClient } from "@/features/auth/global-auth-client";
import { AuthProvider } from "@/providers/auth-provider";
import { ModeProvider } from "@/providers/mode-provider";

import KnowledgePage from "./page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/knowledge",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const listKbDatabases = vi.fn();
const listKbChunkPresets = vi.fn();
const listKbEmbeddingModels = vi.fn();
const createKbDatabase = vi.fn();

vi.mock("@/lib/kb-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-api")>();
  return {
    ...actual,
    listKbDatabases: (...args: unknown[]) => listKbDatabases(...args),
    listKbChunkPresets: (...args: unknown[]) => listKbChunkPresets(...args),
    listKbEmbeddingModels: (...args: unknown[]) => listKbEmbeddingModels(...args),
    createKbDatabase: (...args: unknown[]) => createKbDatabase(...args),
  };
});

const authenticatedClient: GlobalAuthClient = {
  getAuthStatus: vi.fn().mockResolvedValue({
    enabled: true,
    user: { id: "u-1", displayName: "张三" },
  }),
  login: vi.fn(),
  loginDemo: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
};

const MODEL_A = {
  spec: "openai/text-embedding-3-small",
  display_name: "Text Embedding 3 Small",
  provider: "openai",
  model_id: "text-embedding-3-small",
  dimension: 1536,
};

function renderPage() {
  return render(
    <AuthProvider client={authenticatedClient}>
      <ModeProvider>
        <KnowledgePage />
      </ModeProvider>
    </AuthProvider>,
  );
}

async function openCreateDialog() {
  renderPage();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "新建知识库" })).toBeInTheDocument(),
  );
  screen.getByRole("button", { name: "新建知识库" }).click();
  await waitFor(() =>
    expect(screen.getByPlaceholderText("请输入知识库名称")).toBeInTheDocument(),
  );
  // 等待下拉选项加载完成
  await waitFor(() =>
    expect(screen.queryByText("正在加载可选模型…")).not.toBeInTheDocument(),
  );
}

describe("新建知识库：嵌入模型必选（Task 5）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listKbDatabases.mockResolvedValue([]);
    listKbChunkPresets.mockResolvedValue([]);
    listKbEmbeddingModels.mockResolvedValue([MODEL_A]);
    createKbDatabase.mockResolvedValue({});
  });

  it("未选择嵌入模型时保存：提示「请选择嵌入模型」，不调创建接口", async () => {
    await openCreateDialog();

    fireEvent.change(screen.getByPlaceholderText("请输入知识库名称"), {
      target: { value: "制度库" },
    });
    screen.getByRole("button", { name: "保存" }).click();

    await waitFor(() =>
      expect(screen.getByText("请选择嵌入模型")).toBeInTheDocument(),
    );
    expect(createKbDatabase).not.toHaveBeenCalled();
  });

  it("不存在「自动」选项；选择模型后保存，接口收到该模型 spec", async () => {
    await openCreateDialog();

    expect(screen.queryByText(/自动（使用 xiaozhi/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("请输入知识库名称"), {
      target: { value: "制度库" },
    });
    fireEvent.change(screen.getByLabelText(/嵌入模型/), {
      target: { value: MODEL_A.spec },
    });
    screen.getByRole("button", { name: "保存" }).click();

    await waitFor(() => expect(createKbDatabase).toHaveBeenCalledTimes(1));
    expect(createKbDatabase).toHaveBeenCalledWith(
      expect.objectContaining({ name: "制度库", embeddingModelSpec: MODEL_A.spec }),
    );
  });

  it("xiaozhi 无可用嵌入模型：保存按钮禁用并提示先配置模型", async () => {
    listKbEmbeddingModels.mockResolvedValue([]);
    await openCreateDialog();

    await waitFor(() =>
      expect(screen.getByText(/请先在 xiaozhi 配置嵌入模型/)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  });
});
