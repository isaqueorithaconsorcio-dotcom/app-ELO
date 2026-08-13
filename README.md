# Elo CRM — versão HTML local

O Elo funciona inteiramente no navegador. Cada vendedor cria um login local neste aparelho e suas listas, contatos, filas, agenda, histórico, mensagens e relatórios são guardados no IndexedDB.

## Recursos incluídos

| Recurso | Funcionamento |
|---|---|
| Login local | O primeiro acesso cria um vendedor com login e senha somente no aparelho. |
| Listas e importação | CSV ou Excel podem criar novas listas; listas existentes são preservadas. |
| Filas de trabalho | O vendedor filtra por “Ainda não liguei”, “Não atendeu”, “Retornar depois”, “Interessado”, “WhatsApp enviado” e demais status. |
| Histórico diário | Cada tratativa recebe data e horário; Hoje, Ontem, 7 dias e data específica não se misturam. |
| WhatsApp | O disparo registra automaticamente uma tratativa de WhatsApp no histórico do contato. |
| Relatórios | O arquivo Excel pode incluir ligações e WhatsApp, com filtros por lista, período, status e tipo. |

## Uso local e backup

Os dados pertencem ao armazenamento do navegador. Evite limpar os dados do site e use periodicamente os relatórios Excel para manter cópias das tratativas importantes. Para mover o uso para outro aparelho, será necessário incluir um recurso de backup/importação em uma próxima etapa.

## Publicação estática

Publique os arquivos do diretório em qualquer hospedagem estática compatível com HTML, CSS e JavaScript. Não é necessário configurar servidor, URL remota ou backend para a operação diária.
