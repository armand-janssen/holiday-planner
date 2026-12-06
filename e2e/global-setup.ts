// Failed logins of an earlier run, or a clock that an interrupted Bruno run left shifted, must
// not lock out or log out this run: both are put back with the API's test controls.
export default async function globalSetup() {
  const api = `http://localhost:${process.env.TEST_API_PORT ?? 3721}`;
  for (const control of ["/test/clock/reset", "/test/login-attempts/clear"]) {
    const response = await fetch(api + control, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw new Error(`${control} answered ${response.status}: is the test stack running?`);
  }
}
