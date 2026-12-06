/** Where the web server finds the API. Never sent to the browser. */
export const apiUrl = () => process.env.API_URL ?? "http://localhost:3001";
