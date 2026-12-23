import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { GlobalAuthClient } from "@/features/auth/global-auth-client";

import { AuthProvider, useAuth, usePermission } from "./auth-provider";

const fullUser = {
  id: "u-1",
  displayName: "张三",
  sessionExpiresAt: "2026-11-10T16:00:00.000Z",
};

function createClientStub(
  overrides: Partial<GlobalAuthClient> = {},
): GlobalAuthClient {
  return {
    getAuthStatus: vi.fn().mockRejectedValue({code:"AUTH_REQUIRED"}),
    login: vi.fn().mockResolvedValue({ user: fullUser }),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="status">{auth.status}</span>
      <span data-testid="user">{auth.user?.displayName ?? ""}</span>
      <span data-testid="generation">{auth.identityGeneration}</span>
      <span data-testid="error">{auth.errorMessage ?? ""}</span>
      <button type="button" onClick={() => void auth.login("u", "p")}>
        login
      </button>
      <button type="button" onClick={() => void auth.logout()}>
        logout
      </button>
      <button type="button" onClick={() => auth.invalidate()}>
        invalidate
      </button>
      <button type="button" onClick={() => auth.retry()}>
        retry
      </button>
    </div>
  );
}

function renderWithClient(client: GlobalAuthClient) {
  return render(
    <AuthProvider client={client}>
      <Probe />
    </AuthProvider>,
  );
}

describe("AuthProvider（全局登录态）", () => {
  it("挂载时恢复完整登录态：me → authenticated + 真实用户", async () => {
    const client = createClientStub({
      getAuthStatus: vi.fn().mockResolvedValue({ user: fullUser }),
    });
    renderWithClient(client);

    expect(screen.getByTestId("status").textContent).toBe("checking");
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    expect(screen.getByTestId("user").textContent).toBe("张三");
  });

  it("clears only identity scoped routes and progress on logout", async () => {
    sessionStorage.setItem("agent-hub:skill-route:daily", "/skills/private");
    sessionStorage.setItem("skill-creator-safe-progress", "private");
    sessionStorage.setItem("unrelated", "preserved");
    renderWithClient(createClientStub({getAuthStatus:vi.fn().mockResolvedValue({user:fullUser})}));
    await screen.findByText("张三");
    await act(async () => screen.getByText("logout").click());
    expect(sessionStorage.getItem("agent-hub:skill-route:daily")).toBeNull();
    expect(sessionStorage.getItem("skill-creator-safe-progress")).toBeNull();
    expect(sessionStorage.getItem("unrelated")).toBe("preserved");
    sessionStorage.removeItem("unrelated");
  });


  it("挂载时未登录：401/AUTH_REQUIRED → anonymous，而不是 error", async () => {
    const client = createClientStub({
      getAuthStatus: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("未登录"), { code: "AUTH_REQUIRED", status: 401 }),
        ),
    });
    renderWithClient(client);

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );
    expect(screen.getByTestId("error").textContent).toBe("");
  });

  it("挂载时网络错误 → error，可 retry 恢复", async () => {
    const getAuthStatus = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("网络请求失败"), { code: "NETWORK_ERROR" }))
      .mockResolvedValueOnce({ user: fullUser });
    renderWithClient(createClientStub({ getAuthStatus }));

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("error"),
    );
    expect(screen.getByTestId("error").textContent).not.toBe("");

    await act(async () => {
      screen.getByText("retry").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
  });

  it("login 成功（完整会话）→ authenticated", async () => {
    const client = createClientStub();
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );

    await act(async () => {
      screen.getByText("login").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    expect(screen.getByTestId("user").textContent).toBe("张三");
    expect(client.login).toHaveBeenCalledWith(
      { username: "u", password: "p" },
      expect.anything(),
    );
  });


  it("login 失败（账号错误）→ anonymous + 错误文案", async () => {
    const client = createClientStub({
      login: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("账号或授权无效"), { code: "AUTH_REQUIRED", status: 401 }),
        ),
    });
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );

    await act(async () => {
      screen.getByText("login").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );
    expect(screen.getByTestId("error").textContent).toContain("账号或授权无效");
  });


  it("logout → anonymous，且 identityGeneration 递增", async () => {
    const client = createClientStub({
      getAuthStatus: vi.fn().mockResolvedValue({ user: fullUser }),
    });
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    const before = Number(screen.getByTestId("generation").textContent);

    await act(async () => {
      screen.getByText("logout").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );
    expect(Number(screen.getByTestId("generation").textContent)).toBeGreaterThan(
      before,
    );
  });

  it("invalidate（业务接口 401）→ anonymous + generation 递增，不发请求", async () => {
    const client = createClientStub({
      getAuthStatus: vi.fn().mockResolvedValue({ user: fullUser }),
    });
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    const before = Number(screen.getByTestId("generation").textContent);
    const calls = {
      status: (client.getAuthStatus as ReturnType<typeof vi.fn>).mock.calls.length,
    };

    act(() => {
      screen.getByText("invalidate").click();
    });
    expect(screen.getByTestId("status").textContent).toBe("anonymous");
    expect(Number(screen.getByTestId("generation").textContent)).toBeGreaterThan(
      before,
    );
    expect(
      (client.getAuthStatus as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBe(calls.status);
  });

  it("并发竞态：login 进行中触发 logout，最终以后发起的 logout 为准", async () => {
    let resolveLogin!: (value: { user: typeof fullUser }) => void;
    const client = createClientStub({
      login: vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveLogin = resolve;
          }),
      ),
    });
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );

    act(() => {
      screen.getByText("login").click();
    });
    act(() => {
      screen.getByText("logout").click();
    });
    // login 迟到返回，不应覆盖 logout 的结果
    await act(async () => {
      resolveLogin({ user: fullUser });
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("anonymous"),
    );
  });

  it("同一用户重复恢复不递增 generation；换用户递增", async () => {
    const getAuthStatus = vi
      .fn()
      .mockResolvedValue({ user: fullUser });
    const client = createClientStub({ getAuthStatus });
    renderWithClient(client);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    const first = Number(screen.getByTestId("generation").textContent);

    await act(async () => {
      screen.getByText("retry").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("authenticated"),
    );
    expect(Number(screen.getByTestId("generation").textContent)).toBe(first);

    getAuthStatus.mockResolvedValue({
      enabled: true,
      user: { ...fullUser, id: "u-2", displayName: "李四" },
    });
    await act(async () => {
      screen.getByText("retry").click();
    });
    await waitFor(() =>
      expect(screen.getByTestId("user").textContent).toBe("李四"),
    );
    expect(Number(screen.getByTestId("generation").textContent)).toBeGreaterThan(
      first,
    );
  });

  it("ignores a delayed 401 from a previous login", async () => {
    let expire!: () => void;
    function Observer() {
      const { invalidate } = useAuth();
      return <button onClick={() => { expire = invalidate; }}>capture</button>;
    }
    const client = createClientStub({ getAuthStatus: vi.fn().mockResolvedValue({ user: fullUser }),
      login: vi.fn().mockResolvedValue({ user: { id: "u-2", displayName: "李四" } }) });
    render(<AuthProvider client={client}><Probe /><Observer /></AuthProvider>);
    await screen.findByText("张三");
    screen.getByText("capture").click();
    await act(async () => screen.getByText("login").click());
    await screen.findByText("李四");
    act(() => expire());
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
  });

  it("useAuth 在 AuthProvider 外使用抛错", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
    consoleError.mockRestore();
  });
});

it("checks grants again on same-ID permission changes and preserves sessions on dependency errors",async()=>{
 const status=vi.fn().mockResolvedValue({user:{...fullUser,capabilities:["skill.create"]}});
 const client=createClientStub({getAuthStatus:status});
 function Access(){
  const {can}=usePermission();
  const {recheckSession}=useAuth();
  return <button onClick={()=>void recheckSession()}>{can("skill.create")?"可创建":"只读"}</button>;
 }
 render(<AuthProvider client={client}><Access/><Probe/></AuthProvider>);
 const btn=await screen.findByText("可创建");
 for(const code of [403,503]){
  status.mockRejectedValueOnce({status:code});
  await act(async()=>btn.click());
  expect(btn).toHaveTextContent("可创建");
 }
 const first=screen.getByTestId("generation").textContent;
 status.mockResolvedValueOnce({user:fullUser});
 await act(async()=>btn.click());
 expect(btn).toHaveTextContent("只读");
 expect(screen.getByTestId("generation").textContent).not.toBe(first);
 status.mockRejectedValueOnce({status:401,code:"AUTH_REQUIRED"});
 await act(async()=>btn.click());
 expect(screen.getByTestId("status")).toHaveTextContent("anonymous");
});
