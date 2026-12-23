export default async function finishIamFixture() {
  const lab = process.env.IAM_TEST_LAB;
  if (!lab || !/^iam-t3-[a-f0-9]+$/.test(lab)) throw Error("Missing IAM lab");
  const response = await fetch("http://127.0.0.1:3207/__iam/finish", {
    method: "POST",
    headers: { "x-iam-test-lab": lab },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status !== 204) throw Error("IAM fixture cleanup failed");
}
