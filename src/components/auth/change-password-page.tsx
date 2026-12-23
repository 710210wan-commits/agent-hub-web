"use client";

import { useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/providers/auth-provider";

export function ChangePasswordPage() {
  const { changePassword, logout } = useAuth();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get("current") ?? "");
    const newPassword = String(data.get("next") ?? "");
    if (!currentPassword) return setError("请输入当前密码");
    if (
      !newPassword.trim() ||
      Array.from(newPassword).length < 15 ||
      newPassword.length > 4096 ||
      /\p{Cc}/u.test(newPassword)
    )
      return setError("新密码至少 15 个字符，不能包含控制字符");
    if (currentPassword === newPassword)
      return setError("新密码不能与当前密码相同");
    if (newPassword !== data.get("confirm"))
      return setError("两次输入的新密码不一致");
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await changePassword({ currentPassword, newPassword });
    } catch (failure) {
      const status =
        failure && typeof failure === "object" && "status" in failure
          ? failure.status
          : undefined;
      setError(
        status === 403
          ? "请检查当前密码或登录来源"
          : status === 429
            ? "尝试过于频繁，请稍后重试"
            : "未能确认修改结果，请重新登录后检查",
      );
    } finally {
      form.reset();
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="auth-login">
      <form className="kb-detail-panel kb-login-card" onSubmit={submit}>
        <h1>修改初始密码</h1>
        <p className="kb-detail-description">
          新密码至少 15 个字符。修改后请重新登录。
        </p>
        {(
          [
            ["current", "当前密码"],
            ["next", "新密码"],
            ["confirm", "确认新密码"],
          ] as const
        ).map(([name, label]) => (
          <label key={name} className="kb-login-field">
            <span>{label}</span>
            <input
              name={name}
              type="password"
              autoComplete={
                name === "current" ? "current-password" : "new-password"
              }
              maxLength={4096}
              disabled={busy}
              required
            />
          </label>
        ))}
        {error && (
          <p role="alert" className="kb-login-error">
            {error}
          </p>
        )}
        <button className="kb-primary-button" type="submit" disabled={busy}>
          {busy ? "正在修改…" : "确认修改"}
        </button>
        <button type="button" disabled={busy} onClick={() => void logout()}>
          退出登录
        </button>
      </form>
    </div>
  );
}
