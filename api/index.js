// Função da Vercel que atende tudo em /api/* (o vercel.json manda esses pedidos para cá).
// Sobe a API NestJS, já compilada em apps/api/dist durante o build, uma vez por instância,
// e repassa cada pedido para ela sem o prefixo /api, como o Vite faz no computador.
const { criarApp } = require('../apps/api/dist/criar-app');

let servidor;

function subirApi() {
  servidor ??= criarApp()
    .then(async (app) => {
      await app.init();
      return app.getHttpAdapter().getInstance();
    })
    .catch((erro) => {
      servidor = undefined; // tenta de novo no próximo pedido
      throw erro;
    });
  return servidor;
}

module.exports = async (req, res) => {
  const express = await subirApi();
  const resto = req.url.replace(/^\/api/, '');
  req.url = resto.startsWith('/') ? resto : `/${resto}`;
  express(req, res);
};
