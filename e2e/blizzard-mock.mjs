/**
 * Battle.net simulé pour les tests de bout en bout (port 4199) : page d'accord qui renvoie tout de suite au site, jeton
 * et identité du compte (connexion avec Battle.net). Aucun appel à Blizzard pendant les tests.
 */
import http from "node:http";

const PORT = Number(process.env.BNET_MOCK_PORT ?? 4199);
const json = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/authorize") {
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.search = new URLSearchParams({ code: "e2e-code", state: url.searchParams.get("state") ?? "" }).toString();
    res.writeHead(302, { Location: back.toString() }); return res.end();
  }
  if (url.pathname === "/token" && req.method === "POST") {
    let body = "";
    req.on("data", d => { body += d; });
    req.on("end", () => json(res, 200, { access_token: "user-token" }));
    return;
  }
  if (url.pathname === "/userinfo") return json(res, 200, { id: 4242, battletag: "Testeur#1234" });
  json(res, 404, { code: 404 });
}).listen(PORT, "127.0.0.1");
