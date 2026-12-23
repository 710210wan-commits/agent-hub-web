import { expect, it, vi } from "vitest";
import { createGlobalAuthClient } from "./global-auth-client";

const user = { id: "dsi-1", displayName: "测试", capabilities: ["skill.use"] };
it("uses the returned DSI identity without a KB probe and restores only through me", async () => {
  const fetchFn = vi.fn().mockResolvedValueOnce(Response.json({success:true,user}))
    .mockResolvedValueOnce(Response.json({user})).mockResolvedValueOnce(Response.json({ok:true}));
  const client = createGlobalAuthClient({fetchFn});
  expect(client).not.toHaveProperty("loginDemo");
  await expect(client.login({ username: "test", password: "test" })).resolves.toEqual({ user });
  await expect(client.getAuthStatus()).resolves.toEqual({ user });
  await client.logout();
  expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(["/agent-api/auth/login", "/agent-api/auth/me", "/agent-api/auth/logout"]);
  expect(fetchFn.mock.calls[1][1]).toMatchObject({cache:"no-store", credentials:"same-origin"});
});
it("never interprets a legacy status as a DSI session", async () => {
  const fetchFn = vi.fn().mockResolvedValue(Response.json({enabled:false, xiaozhiUrl:""}));
  await expect(createGlobalAuthClient({fetchFn}).getAuthStatus()).rejects.toMatchObject({code:"INVALID_RESPONSE"});
  expect(fetchFn.mock.calls[0][0]).toBe("/agent-api/auth/me");
});

it("distinguishes wrong credentials from an expired platform session", async () => {
  const fetchFn = vi.fn().mockResolvedValue(Response.json({code:401, message:"用户名或密码错误", data:null}, {status:401}));
  await expect(createGlobalAuthClient({fetchFn}).login({username:"wrong",password:"wrong"}))
    .rejects.toMatchObject({status:401, message:"用户名或密码错误"});
});

it("restores only the restricted identity on a password challenge and sends no identity fields", async ()=>{
 const restricted = {...user, mustChangePassword:true, authMode:"database",capabilities:[]};
 const fetchFn=vi.fn().mockResolvedValueOnce(Response.json({details:{code:"PASSWORD_CHANGE_REQUIRED",user:restricted}},{status:401})).mockResolvedValueOnce(Response.json({ok:true}));
 const client=createGlobalAuthClient({fetchFn});
 expect((await client.getAuthStatus()).user).toEqual(restricted);
 const fields={currentPassword:"first synthetic value",newPassword:"different synthetic value"};
 await client.changePassword!(fields);
 expect(fetchFn.mock.calls[1][0]).toBe("/agent-api/auth/change-password");
 expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual(fields);
});
it("does not promote a malformed challenge to a full session",async()=>{
 const fetchFn=vi.fn().mockResolvedValue(Response.json({details:{code:"PASSWORD_CHANGE_REQUIRED",user}},{status:401}));
 await expect(createGlobalAuthClient({fetchFn}).getAuthStatus()).rejects.toMatchObject({status:401});
});
