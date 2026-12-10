# RBI CNC — Produção, Compras e Instalação

Site para controlar as máquinas **Slim** e **Master** (e outros modelos que você criar):
lista de material, estoque (aqui + com o Rafael), lista de compras, pedidos de compra,
agendamento e prazos de cada máquina, entrega da estrutura, entrega da elétrica, checklists,
número do cliente, etiqueta/romaneio de envio e agenda de instalação.

Os dados iniciais (100 itens, estoque, com o Rafael e as listas Slim/Master) vieram da planilha
`LISTA_DE_MATERIAL_CNC_RBI_ESTOQUE_COMPRAS_2.xlsx`.

## Acessos (perfis)

| Perfil | Quem | O que faz |
|---|---|---|
| Administrador | Você | Tudo: modelos, listas de material, checklists, usuários, backup |
| Compras / Planejamento | Victor | Lista de compras e pedidos, estoque, clientes, cadastro de máquinas, agendamento, prazos, entrega da estrutura, entrega da elétrica, envio, instalação |
| Montagem da estrutura | Rafael | Vê as máquinas e listas, marca o checklist da estrutura, informa a entrega da estrutura e atualiza o estoque que está com ele |
| Montagem elétrica / Instalação / Consulta | (opcional) | Para quando entrar mais gente |

## 1) Testar (modo local)
Abra o `index.html` ou o link do GitHub Pages. Logins iniciais:
`admin / admin123`, `rafael / rafael123`, `victor / victor123` — **troque as senhas**.
No modo local os dados ficam **só naquele navegador**.

## 2) Publicar no GitHub Pages
1. Crie um repositório no GitHub (ex.: `rbi-cnc`) e envie estes arquivos.
2. No repositório: **Settings → Pages → Source: Deploy from a branch → main / (root) → Save**.
3. Em 1–2 minutos o site fica em `https://SEU-USUARIO.github.io/rbi-cnc/`.

> Se o repositório for público, qualquer pessoa vê o código (não os dados, que ficam no Supabase).

## 3) Dados compartilhados (Rafael e Victor no celular deles) — Supabase grátis
1. Crie uma conta em https://supabase.com → **New project**.
2. **SQL Editor → New query**, cole o conteúdo de `supabase.sql` e clique **Run**.
3. **Authentication → Users → Add user**: crie o seu e-mail com senha (marque *Auto confirm*).
   Depois crie o do Rafael e o do Victor.
4. **Project Settings → API**: copie *Project URL* e a chave *anon public* para o `config.js`.
5. Envie o `config.js` atualizado para o GitHub.
6. Entre no site com **o seu e-mail primeiro** (o primeiro a entrar vira administrador e a planilha é carregada).
7. Em **Usuários**, cadastre o Rafael (perfil *Montagem da estrutura*) e o Victor (perfil *Compras / Planejamento*) com os mesmos e-mails do passo 3.
8. Se já usou o modo local: no modo local vá em **Backup → Baixar backup** e, já no Supabase, **Restaurar backup**.

## Processo / Status (onde está cada máquina)
Menu **Processo / Status**: quadro com uma coluna por fase
(Aguardando início → Montagem estrutura → Montagem elétrica → Testes → Pronta p/ envio → Em transporte → Instalação agendada → Instalada).
Cada cartão mostra: checklist da fase (ex.: 4/11), próxima tarefa, responsável, dias na fase, prazo e atraso.
Também existe a visão **Lista**. Dentro da máquina aparece a linha do tempo das fases, o andamento geral em % e o botão para avançar a fase.

## Material da estrutura (Rafael)
Em **Modelos e listas → Slim/Master → Lista de material → Estrutura**, o Rafael pode:
- **Colar lista do Excel** (colunas Descrição · Unidade · Quantidade por máquina), aplicando no Slim, no Master ou nos dois;
- criar **Novo item de estrutura** (IDs S001, S002…), editar a quantidade e remover itens;
- inserir uma lista base sugerida (só os nomes, com quantidade 0 para preencher).
Os itens de estrutura entram no cálculo de compras (filtro **Estrutura** na tela Compras).

## Fotos
Em cada etapa do checklist há o botão 📷 (no celular abre a câmera ou a galeria). As fotos são reduzidas automaticamente,
ficam na aba **Fotos** da máquina e marcam sozinhas o item "Fotos…" do checklist.
No modo local ficam no navegador; no Supabase ficam no Storage (o `supabase.sql` já cria o espaço "fotos").
Use **Backup → Baixar backup com fotos** para levar as fotos do modo local para o Supabase.

## Documentos e projetos
Menu **Documentos e projetos**: envie manuais, projetos 3D (STEP, DWG, STL…), projetos elétricos, desenhos, programas, contratos.
Cada documento pode ser guardado em **um ou mais clientes** e/ou em **máquinas específicas**.
Marcando "padrão do modelo", ele aparece em todas as máquinas daquele modelo (ex.: manual da Slim).
Na página de cada **cliente** (Clientes → clique no cliente) aparecem as máquinas, todos os documentos guardados e as manutenções.
Na máquina, a aba **Documentos** mostra tudo que vale para ela.

## Manutenções
Menu **Manutenções** e aba **Manutenções** de cada máquina. Cada manutenção (OS-0001, OS-0002…) fica ligada à máquina e,
por ela, ao cliente. Campos: data, tipo (preventiva, corretiva, garantia…), status, técnico, problema, serviço realizado,
peças trocadas, horas, custo, horímetro, próxima preventiva e **anexos** (fotos, relatório, OS assinada).
As manutenções e as próximas preventivas também aparecem na **Agenda**.

> Supabase grátis: até 50 MB por arquivo e 1 GB no total. Projetos 3D muito grandes: compacte em ZIP.

## Como funciona o cálculo de compras
`COMPRAR = necessário − estoque aqui − com o Rafael − a chegar − pedidos já abertos`
- **Necessário** = lista de material do modelo × máquinas em aberto (ou a simulação “3 Slim + 3 Master”).
- Quando a máquina começa, use **Baixar material do estoque** na aba *Lista de material* da máquina:
  desconta do estoque e tira a máquina do cálculo.
- Pedido de compra: *A pedir → Pedido → Receber* (ao receber, soma no estoque; recebimento parcial gera saldo).

## Arquivos
- `index.html`, `styles.css`, `app.js` — o site
- `db.js` — armazenamento (local ou Supabase)
- `seed.js` — dados da planilha
- `config.js` — chaves do Supabase
- `supabase.sql` — tabela do banco
