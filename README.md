# Fidelidade — NúcleoTec

Programa de fidelidade digital sem cartão e sem app. Duas páginas ligadas ao mesmo banco de dados:

| Página | Quem usa | O que faz |
|---|---|---|
| `index.html` | **Lojista** | Busca o cliente pelo telefone, dá `+1 ponto`, resgata o prêmio, vê o painel e os clientes sumidos, gera o QR code |
| `cliente.html` | **Cliente** | Digita o telefone (ou abre pelo QR code), vê o cartão de pontos, entra no programa. A tela atualiza sozinha a cada 5 s |

## Parte 1: testar agora, sem banco (modo demonstração)

1. Extraia o zip.
2. Dê dois cliques no `index.html` (lojista) e, em **outra aba do mesmo navegador**, no `cliente.html`.
3. Teste: no lojista busque `11987654321` (Ana) e dê `+1 ponto`; no cliente digite o mesmo número e veja o ponto aparecer.

Nesse modo os dados ficam só no navegador. Serve para ensaiar, mas **não** para o lojista usar no celular dele.

## Parte 2: ligar o banco de verdade (Supabase), passo a passo

Você não precisa entender de banco: são 4 cliques e 2 colagens.

**1. Criar o projeto**
- Entre em **supabase.com**, crie uma conta (pode usar o Google) e clique em **New project**.
- Nome: `fidelidade`. Crie uma senha (guarde, mas não vamos usar). Região: **South America (São Paulo)**. Plano **Free**. Aguarde 1 a 2 minutos.

**2. Criar as tabelas (colagem 1)**
- No menu da esquerda: **SQL Editor** → **New query**.
- Abra o arquivo `schema.sql`, copie **tudo**, cole e clique em **Run**.
- Deve aparecer "Success. No rows returned". Se rodar de novo, não tem problema.

**3. Facilitar o login**
- Menu **Authentication** → **Sign In / Providers** (ou *Providers*) → **Email**.
- Desligue **Confirm email** e salve. Assim o lojista cria a conta e já entra, sem esperar e-mail.

**4. Copiar as chaves (colagem 2)**
- Menu **Project Settings** (engrenagem) → **API** (ou *Data API / API Keys*).
- Copie a **Project URL** e a chave **anon / public**.
- Abra o `config.js` e cole:

```js
window.FIDELIDADE_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi..."
};
```

A chave `anon` pode ficar no site: quem protege os dados é a segurança por loja que o `schema.sql` já criou.
**Nunca** use a chave `service_role` aqui.

## Parte 3: publicar (para a banca e para os lojistas)

1. Entre em **app.netlify.com/drop** (crie conta grátis).
2. Arraste a **pasta `fidelidade`** (já com o `config.js` preenchido).
3. Você recebe um link `https://nome.netlify.app`:
   - `…/index.html` → painel do lojista (cria a conta na primeira vez)
   - `…/cliente.html?loja=XXXX` → página do cliente. **Esse link com o código da loja aparece na aba Config do lojista, junto com o QR code.**

Se alterar algum arquivo, arraste a pasta de novo.

## Personalizar para o cliente (marca e cartaz)

- **Cor e logo da loja:** coloque a imagem (ex.: `logo.png`) dentro da pasta e preencha `BRAND` no `config.js`:
  `cor: "#e4572e"` e `logo: "logo.png"`. As duas páginas e o cartaz passam a usar a cor e o logo.
- **Cartaz com QR code:** no painel do lojista, aba **Config** → **Imprimir cartaz com QR code**. Imprima em A5 ou A4 (desmarque "Cabeçalhos e rodapés").
- **Roteiro de entrevista:** veja `roteiro-entrevista.md`.

## Roteiro da demonstração (2 minutos)

1. Mostre o QR code na aba **Config** e abra a página do cliente no celular.
2. Cliente digita o telefone e entra no programa (0 pontos).
3. No lojista, busque o telefone e dê `+1 ponto`: o celular do cliente atualiza sozinho.
4. Repita até a meta: aparece "Prêmio liberado" nos dois lados. Resgate.
5. Mostre o **Painel** (clientes, pontos do mês, clientes sumidos com o botão do WhatsApp).

Dica: deixe 2 ou 3 clientes já com pontos antes de apresentar, para o painel não ficar vazio.

## Estrutura

| Arquivo | Função |
|---|---|
| `index.html` / `app.js` | Painel do lojista |
| `cliente.html` / `cliente.js` | Página do cliente |
| `cartaz.html` | Cartaz imprimível com o QR code da loja |
| `brand.js` | Aplica a cor e o logo definidos em `config.js` |
| `roteiro-entrevista.md` | Perguntas para a conversa com o dono |
| `styles.css` | Visual compartilhado, pensado para celular |
| `config.js` | Chaves do Supabase (vazio = modo demonstração) |
| `schema.sql` | Tabelas `lojas`, `clientes`, `movimentacoes`, segurança e as funções da página do cliente |

## Como funciona o banco (para explicar à banca)

- 3 tabelas: **lojas** (nome, meta, prêmio), **clientes** (telefone, nome) e **movimentacoes** (cada ponto ou resgate, com data).
- O saldo não é guardado: é calculado (`pontos − resgates × meta`), então o histórico nunca fica inconsistente.
- **Lojista:** entra com e-mail e senha e só enxerga a própria loja (regra de segurança por linha, RLS).
- **Cliente:** não lê as tabelas. Só chama duas funções, `consultar_cartao` e `entrar_no_programa`, que devolvem apenas o saldo do telefone informado.

## Limitações (bom citar como "próximos passos")

- Quem sabe o telefone de um cliente consegue ver os pontos dele (não há senha do cliente).
- Não há limite de 1 ponto por dia nem proteção contra pontos repetidos.
- Um lojista por loja, sem funcionários com permissões diferentes.
- O aviso de WhatsApp é um link manual, não automático.
- Resgate e pontos não têm "desfazer".
