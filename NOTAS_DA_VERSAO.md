# Elo CRM — Versão local-first

Esta entrega transforma o Elo em um CRM de prospecção que funciona **integralmente no navegador do aparelho**, com dados persistidos em IndexedDB por vendedor e sem Apps Script, URL remota ou sincronização externa.

| Área | Entrega incluída |
|---|---|
| Operação local | Login por vendedor com senha local; dados separados por vendedor; listas, contatos, histórico, agenda, modelos e configurações persistidos no aparelho. |
| Disparador | Aba principal para trabalhar listas existentes ou importar uma nova planilha; filtros por status, WhatsApp e campos disponíveis; abertura manual por contato. |
| Mensagens | Edição livre antes do uso, modelos salvos localmente e variáveis como `{nome}`, `{cidade}`, `{empresa}` e demais colunas importadas. |
| Registro | Cada abertura efetiva de WhatsApp registra data, hora, contato, tipo, mensagem, modelo e origem, preservando a timeline do contato. |
| Contatos | Indicadores visuais discretos de telefone e WhatsApp; tela de detalhe com dados do cliente, status, ações rápidas e histórico por data. Após registrar uma ligação, o contato continua acessível pela opção **Todos os contatos** e pelo botão de retorno do discador. |
| Relatórios | Filtros de período, lista, status e tipo; exportação Excel com tipo de tratativa, mensagem, modelo e origem. |

## Arquivos para publicação

O GitHub Pages usa os arquivos abaixo. As cópias de compatibilidade na raiz também foram sincronizadas.

| Caminho | Finalidade |
|---|---|
| `index.html` | Interface, navegação e telas do PWA. |
| `css/style.css` | Estilos da interface e indicadores visuais. |
| `js/app.js` | Navegação, importação, Disparador, WhatsApp, histórico e relatórios. |
| `js/db.js` | Banco local IndexedDB, filtros, filas e histórico. |
| `js/api.js` | Autenticação local por vendedor. |
| `service-worker.js` | Cache offline atualizado para `elo-html-local-v7`. |

## Validação realizada

Foram executadas verificações de sintaxe com `node --check` nos arquivos JavaScript publicados e nas cópias de compatibilidade. Também foi confirmado que os arquivos executáveis não contêm referências ativas a Apps Script, `google.script.run` ou `WEB_APP_URL`.

> Para usuários que já instalaram o PWA, recomenda-se fechar e abrir o aplicativo uma vez após a publicação para que o novo cache seja ativado.
