# Plano de implementação da interface — demo de clínica de estética

Este documento é um briefing para uma IA implementar a interface da aplicação. Leia também [PLANO_IMPLEMENTACAO.md](./PLANO_IMPLEMENTACAO.md), que define a arquitetura, as regras de negócio, os endpoints, a autenticação e a mensageria.

## Instrução para a IA executora

Antes de propor o visual ou escrever código, procure nas pastas `.claude`, especialmente `.claude/skills`, uma skill de UI/UX aplicável ao projeto. Leia o `SKILL.md` encontrado e siga suas instruções durante o planejamento, a implementação e a revisão visual. Se houver mais de uma skill pertinente, escolha a mais adequada à criação de interface web e explique brevemente a escolha. Se não encontrar nenhuma, informe isso e prossiga com boas práticas de UI/UX; não afirme ter usado uma skill ausente.

Inspecione o repositório e reaproveite os padrões e componentes existentes antes de escolher bibliotecas ou criar arquivos. Siga as instruções do projeto. Implemente apenas as fases autorizadas pelo usuário; não alegue que uma tela, integração ou teste está concluído se não estiver.

## Objetivo e contexto

Criar uma interface responsiva, acessível e convincente para demonstrar a jornada completa de uma clínica de estética: agendamento pelo cliente, acompanhamento, gestão administrativa, CRM simples e confirmação em um simulador de WhatsApp. O projeto deve ser apresentável em portfólio e fácil de demonstrar a uma clínica.

A stack é Next.js App Router com TypeScript. O sistema utiliza PostgreSQL, RabbitMQ e um worker separado. A interface deve consumir a API definida no plano principal e refletir atualizações assíncronas por polling. A confirmação de WhatsApp é inteiramente simulada; não prometer envio de mensagens reais. Sem pagamentos, cadastro complexo, prontuário ou seleção de profissional.

## Princípios de experiência e direção visual

- Interface serena, profissional e acolhedora, com linguagem simples em português do Brasil e identidade visual apropriada a uma clínica de estética.
- Usar paleta discreta, com uma cor de destaque, superfícies bem contrastadas e tipografia legível. Criar tokens de cor, espaçamento, bordas e tipografia; evitar depender apenas de cor para transmitir status.
- Priorizar clareza e rapidez: mostrar a próxima ação, reduzir campos e manter a jornada de agendamento objetiva.
- Layout adaptável a celular, tablet e desktop. No celular, evitar tabelas largas e preservar alvos de toque confortáveis.
- Acessibilidade: HTML semântico, rótulos explícitos, foco visível, navegação por teclado, mensagens de erro associadas aos campos, contraste adequado e anúncio de atualizações relevantes para leitores de tela. Respeitar preferências de movimento reduzido.
- Estados de carregamento, vazio, erro e sucesso devem existir de verdade em cada fluxo, sem indicadores permanentes ou dados inventados apresentados como integração concluída.
- Não inserir dados reais de saúde ou imagens de pessoas como se fossem clientes reais. Usar conteúdo e nomes fictícios.

## Navegação e estrutura

A experiência começa em uma tela inicial limpa e focada (`/`), **sem sidebar**, apresentando o aviso de demonstração e dois caminhos claros dentro da **mesma sessão demo isolada** (sem login nem senha):

- **Entrar como Cliente** → redireciona para `/minhas-consultas`
- **Entrar como Admin** → redireciona para `/admin`

Após entrar em qualquer uma das áreas, uma **sidebar geral contextual** fica fixa à esquerda no desktop (`lg+`) e disponível em drawer acessível no mobile (`< lg`), alternando os links conforme o modo ativo:

- **Modo Cliente:** **Minhas consultas** (`/minhas-consultas`), **Agendar** (`/agendar`) e **WhatsApp cliente** (`/whatsapp`).
- **Modo Admin:** **Consultas (Admin)** (`/admin`) e **CRM** (`/crm`).
- **Rodapé da sidebar:** atalho para troca livre entre modos (**Trocar para Admin** / **Trocar para Cliente**), link **Tela inicial** (`/`), nome fictício da sessão, aviso da demonstração e botão **Reiniciar demonstração** (com confirmação explicando a perda de acesso aos dados atuais).

Não apresentar as áreas de demonstração como contas administrativas reais.

Exibir um aviso discreto e sempre acessível:

> Esta é uma demonstração. Seu perfil e suas consultas dependem dos dados deste navegador e expiram após 7 dias. Não informe dados reais.

## Telas e critérios de aceitação

### 0. Tela inicial — `/`

- Tela limpa, sem sidebar, destacando a marca **Clínica Lumière Estética**, o aviso persistente da demonstração e dois cartões grandes: **Entrar como Cliente** (`/minhas-consultas`) e **Entrar como Admin** (`/admin`), explicando brevemente o que cada área exibe.
- Deixar explícito que ambos os modos compartilham a mesma sessão fictícia isolada por navegador.

### 1. Agendar — `/agendar`

- Apresentar os serviços disponíveis em cartões ou lista com nome, duração e preço ilustrativo retornados pela API.
- Guiar a pessoa por serviço, data, horário e revisão antes da confirmação. Mostrar claramente a seleção atual e permitir voltar sem perder escolhas válidas.
- Exibir apenas datas e horários retornados pela disponibilidade; comunicar quando não houver horários e oferecer a escolha de outra data.
- Durante o envio, impedir cliques duplicados. Em conflito de horário (`409`), explicar o ocorrido, atualizar a disponibilidade e preservar as demais escolhas possíveis.
- No sucesso, exibir resumo, status real e atalhos para **Minhas consultas** e **WhatsApp simulado**. A confirmação da consulta só deve aparecer após o retorno da API.

### 2. Minhas consultas — `/minhas-consultas`

- Listar apenas consultas do visitante, com serviço, data, horário e status; oferecer acesso à conversa correspondente e atalho **Novo agendamento** para `/agendar`.
- Mostrar estado vazio com atalho para `/agendar`, carregamento e opção de tentar novamente em caso de erro.
- Atualizar o status por polling, sem remover a seleção ou reiniciar a navegação a cada atualização.

### 3. Painel administrativo — `/admin`

- Mostrar uma visão clara dos agendamentos da sessão, com filtros simples de data e status e organização adequada ao tamanho da tela.
- Para cada consulta, apresentar cliente fictício, serviço, data, horário e status, com ações permitidas pelo estado: solicitar confirmação, remarcar, cancelar ou concluir.
- Para remarcar, oferecer data e horários disponíveis; tratar conflito e seleção expirada. Para cancelar, solicitar confirmação clara da ação.
- Impedir ações inválidas na interface, mas manter o servidor como autoridade das regras. Exibir o erro retornado caso o estado tenha mudado em outra aba.

### 4. CRM em duas colunas — `/crm` (e rota direta `/crm/[id]`)

- Layout **Master-Detail** em duas colunas lado a lado no desktop:
  - **Coluna esquerda:** busca simples por nome e lista de clientes fictícios da sessão com selo de visitante e contador de consultas (`appointmentCount`).
  - **Coluna direita:** ficha do cliente selecionado (nome, contato fictício mascarado, resumo de consultas), atalhos para `/admin` e `/whatsapp` (quando for o visitante) e histórico completo de atendimentos em leitura, refletindo diretamente o status real da agenda (sem segunda fonte de verdade).
- No mobile (`< lg`), exibir a lista primeiro; ao tocar em um cliente, abrir o detalhe com botão **Voltar**.
- Preservar `/crm/[id]` para acesso direto a um cliente específico.
- Apresentar estados de lista vazia, busca sem resultados, cliente não encontrado, carregamento e erro.

### 5. WhatsApp cliente (simulado) — `/whatsapp`

- Identificar claramente a tela como **Simulação local — nenhuma mensagem real é enviada**.
- Preservar a paleta **Clínica Lumière** na sidebar/casca externa e adotar no painel interno do simulador um visual clássico de app de mensagens: topo verde escuro (`#075E54`), lista de conversas lateral (com transição lista → conversa e botão **Voltar** no mobile), fundo bege suave (`#EFEAE2`), bolhas brancas da clínica e verdes (`#D9FDD3`, texto escuro com contraste WCAG AA) do cliente com horário (`HH:mm`) e ícone de check duplo.
- Exibir as conversas e mensagens persistidas para as consultas do visitante, em ordem cronológica. A mensagem automática deve informar serviço, data e hora.
- Em pedidos de confirmação ativos, apresentar **Confirmar** e **Cancelar**. Após o clique, indicar **Processando** e bloquear resposta duplicada; mostrar o resultado apenas quando o backend concluir o processamento.
- Se o processamento demorar ou falhar, apresentar uma mensagem clara e recuperação apropriada sem disparar eventos duplicados. Respostas antigas ou inválidas devem ser desativadas quando o estado recebido do servidor mudar.
- Polling a cada 5 segundos, pausado com aba oculta, conforme o plano principal; preservar posição de leitura sempre que possível e anunciar mensagens novas de forma acessível.

## Componentes sugeridos

Definir os componentes com base nos padrões e bibliotecas já existentes. Possíveis elementos reutilizáveis:

- Layout principal, navegação responsiva e aviso de demonstração.
- Botão, campo, seletor, diálogo de confirmação e mensagens de feedback acessíveis.
- Indicador de status com texto e ícone, sem depender apenas de cor.
- Cartão de serviço, seletor de data e horário e resumo da reserva.
- Cartão ou linha de agendamento, filtros e estados vazios.
- Lista de clientes, ficha e linha de histórico.
- Lista de conversas, bolha de mensagem e ações de resposta.

Aplicar componentes compartilhados apenas onde houver reutilização real. Não acrescentar bibliotecas pesadas sem necessidade e verificar compatibilidade com a stack existente.

## Integração com backend e segurança

- Consumir as rotas existentes definidas no plano principal; adaptar contratos se a implementação real for diferente e documentar qualquer divergência.
- A sessão demo é criada e autenticada pelo servidor com cookies protegidos. Não armazenar JWT nem token de renovação em `localStorage`, URLs ou logs, nem confiar em IDs de sessão fornecidos pelo navegador.
- Respeitar a proteção CSRF, a renovação da sessão e os controles de acesso definidos pelo backend. Em expiração, comunicar o estado e orientar o reinício ou a renovação conforme a API.
- Tratar `400`, `404`, `409`, `429` e `503` com mensagens compreensíveis. Em `429`, respeitar `Retry-After` e evitar repetição automática agressiva.
- Formatar valores em reais e data/hora em português do Brasil, com fuso da clínica `America/Sao_Paulo`, conforme o plano principal.
- Não criar integração fictícia que apresente confirmação ou atualização como concluída antes de a API retornar o estado correspondente.
- Se o backend ainda não estiver pronto, construir telas com uma camada de dados simulada explicitamente identificada, isolada e substituível, sem confundir mock com funcionalidade concluída. Documentar exatamente o que falta integrar.

## Fases de implementação

### Fase 1 — Levantamento e base visual

- [ ] Ler a skill, o plano principal e os padrões existentes do projeto.
- [ ] Mapear rotas e componentes já implementados e definir a direção visual com tokens reutilizáveis.
- [ ] Criar a estrutura responsiva, navegação, aviso da demo e componentes básicos acessíveis.
- **Critério de conclusão:** navegação funciona por teclado e em celular/desktop; identidade e aviso são consistentes.

### Fase 2 — Jornada do cliente

- [ ] Implementar seleção de serviço, data e horário, revisão e envio.
- [ ] Implementar lista de consultas e todos os estados necessários, inclusive conflito de horário.
- [ ] Integrar à API disponível ou registrar claramente o uso de dados simulados.
- **Critério de conclusão:** pessoa consegue percorrer o fluxo completo e compreender cada estado sem perder dados válidos.

### Fase 3 — Administração e CRM

- [ ] Implementar lista de consultas, filtros, ações permitidas e remarcação.
- [ ] Implementar lista de clientes e ficha com histórico.
- [ ] Tratar operações pendentes, concorrência e estados vazios.
- **Critério de conclusão:** ações e status exibidos correspondem às regras do servidor e aos dados da sessão.

### Fase 4 — Simulador e sincronização

- [ ] Implementar interface de conversas e botões de resposta.
- [ ] Conectar polling, pausá-lo em abas ocultas e mostrar processamento e resultado real.
- [ ] Validar atualização das demais telas e bloquear respostas duplicadas ou antigas.
- **Critério de conclusão:** ao concluir o processamento assíncrono, chat, cliente, admin e CRM exibem o mesmo status.

### Fase 5 — Revisão e entrega

- [ ] Verificar fluxos com teclado, leitor de tela quando disponível, contraste, foco e movimento reduzido.
- [ ] Testar visualização em celular, tablet e desktop, inclusive textos longos e dados vazios.
- [ ] Verificar erros de API, expiração de sessão, 409, 429 e indisponibilidade temporária.
- [ ] Executar os testes e verificações adequados existentes no projeto e registrar resultados.
- [ ] Atualizar README com instruções, capturas quando disponíveis, limitações e estado real da integração.
- **Critério de conclusão:** fluxos implementados são navegáveis, acessíveis e testados; pendências e limitações estão explícitas.

## Entrega esperada da IA executora

Informar qual skill foi localizada e utilizada, resumir arquivos alterados, explicar como executar a interface e listar testes realizados, resultados e pendências. Não apresentar mocks como backend funcional nem a simulação como WhatsApp real.
