"use client";

import { useState, type FormEvent } from "react";

import { useAuth } from "@/providers/auth-provider";


export function LoginPage() {
  const { login, status, errorMessage } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState("");

  const busy = status === "checking";
  const error = localError || errorMessage || "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setLocalError("请输入用户名和密码");
      return;
    }
    setLocalError("");
    await login(username.trim(), password);
  }


  return (
    <div className="auth-login">
      <form
        className="kb-detail-panel kb-login-card"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <h1>登录</h1>
        <p className="kb-detail-description">
          使用 DSI 账号登录智能体平台
        </p>

        <label className="kb-login-field">
          <span>用户名</span>
          <input
            autoComplete="username"
            disabled={busy}
            onChange={(event) => {
              setUsername(event.target.value);
              setLocalError("");
            }}
            placeholder="请输入用户名"
            type="text"
            value={username}
          />
        </label>

        <label className="kb-login-field">
          <span>密码</span>
          <input
            autoComplete="current-password"
            disabled={busy}
            onChange={(event) => {
              setPassword(event.target.value);
              setLocalError("");
            }}
            placeholder="请输入密码"
            type="password"
            value={password}
          />
        </label>

        {error ? (
          <div className="kb-notice is-error" role="alert">
            {error}
          </div>
        ) : null}

        <button className="kb-primary-button" disabled={busy} type="submit">
          {busy ? "正在登录…" : "登录"}
        </button>

      </form>
    </div>
  );
}
