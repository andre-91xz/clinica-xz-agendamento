# Instruções para agentes — Agenda de clínica de estética

## Primeiro contato

Antes de alterar o projeto, leia `PLANO_IMPLEMENTACAO.md` para conhecer arquitetura e regras de negócio e, para trabalho de interface, leia também `PLANO_INTERFACE.md`. Inspecione o repositório, as instruções adicionais aplicáveis e o estado atual dos arquivos. Estes planos são referências de implementação, não prova de que a aplicação ou sua infraestrutura já existam. Instruções explícitas mais recentes do usuário prevalecem sobre decisões de planejamento; atualize os planos quando uma decisão aprovada mudar.

Entregue somente o trabalho solicitado na tarefa atual. Preserve alterações existentes e não sobrescreva trabalho do usuário. Não afirme ter executado testes, integração, deploy ou usado uma skill sem tê-lo feito. Ao concluir, informe mudanças, validação realizada e limitações relevantes.

## Produto e escopo

O produto é uma demo básica para clínica de estética: jornada de agendamento, consultas do visitante, painel administrativo demonstrativo, CRM enxuto e simulador interativo de WhatsApp. Navegação deve deixar claro que se trata de uma demonstração com dados fictícios, isolados por navegador e sujeitos à expiração. Não usar dados reais de pacientes ou de saúde.

Não acrescentar WhatsApp real, envio de e-mail/SMS, pagamentos, prontuário, múltiplos profissionais/salas ou autenticação de contas complexa sem pedido explícito. Não apresentar mensagens simuladas como envio real.

## Arquitetura e dados

- Stack prevista: Next.js App Router e TypeScript, PostgreSQL, RabbitMQ, worker independente, Docker Compose e Dokploy. Reaproveite a estrutura existente antes de adicionar dependências.
- A sessão demo é autenticada no servidor com JWT de curta duração em cookie protegido e token opaco de renovação rotativo, conforme o plano. Verifique assinatura, algoritmo permitido, emissor, audiência, expiração e estado ativo da sessão. Nunca armazene tokens no `localStorage`, URLs ou logs.
- Resolva `demo_session_id` a partir da sessão autenticada; nunca confie em um ID de sessão enviado pelo cliente. Filtre todas as leituras e escritas privadas por sessão e proteja referências cruzadas. Catálogo de serviços pode ser compartilhado em leitura; clientes, agenda e mensagens não.
- Proteja operações mutáveis contra CSRF e valide dados no servidor. Preserve rate limiting por sessão e IP confiável, limites de payload e respostas apropriadas de erro. Nunca confie em cabeçalhos de IP fornecidos diretamente pelo cliente.
- Disponibilidade e conflitos de horário precisam de validação no banco e proteção contra concorrência, considerando duração, fuso e sessão. Trate conflito retornando erro compreensível; não confie apenas na validação visual.
- Mantenha as transições e o controle de versão dos agendamentos definidos no plano. O CRM exibe o mesmo status da consulta, sem segunda fonte de verdade.
- Mudanças relevantes e eventos são gravados transacionalmente pela outbox; worker usa confirmações, idempotência, retry e DLQ. Não faça a interface afirmar sucesso assíncrono antes da confirmação no banco.
- Guarde segredos apenas em variáveis de ambiente ou mecanismo seguro; mantenha exemplos sem valores secretos. Não exponha PostgreSQL, RabbitMQ ou painel de gestão publicamente por padrão.

## Interface e acessibilidade

Para interface, siga `PLANO_INTERFACE.md`. Procure uma skill de UI/UX aplicável nas skills disponíveis, inclusive `.claude/skills`, leia suas instruções e aplique-as quando disponíveis. Se não estiver disponível, informe e use boas práticas; não bloqueie o trabalho nem alegue uso de skill ausente.

Crie interface em português do Brasil, responsiva e acessível, com HTML semântico, rótulos, foco visível, navegação por teclado, contraste adequado e respeito a movimento reduzido. Implemente carregamento, vazio, erro, conflito, processamento e sucesso conforme cada fluxo. O simulador deve ser identificado como tal. Quando a API estiver indisponível, documente mocks e pendências sem apresentá-los como integração concluída.

## Qualidade e entrega

Faça mudanças pequenas e coerentes com os padrões existentes; evite dependências e funcionalidades desnecessárias. Valide dados externos, trate falhas e não exponha dados pessoais ou segredos em logs. Execute verificações adequadas ao que foi alterado e reporte falhas ou testes não executados. Em mudanças de segurança, isolamento, concorrência ou mensageria, teste os cenários relevantes, incluindo sessão diferente, eventos duplicados e estados inválidos quando aplicável.

Não faça deploy, publique, envie mensagens a terceiros ou realize ações destrutivas sem autorização apropriada. Mantenha documentação e exemplos compatíveis com o que foi realmente implementado.

## Orquestração de agentes

Quando a plataforma e a tarefa permitirem delegação, o agente principal coordena: lê os planos, divide o trabalho, define contratos e atribui tarefas aos agentes especializados. Inicie com `backend-dados` para acordar modelo e contratos; `worker-mensageria` e `frontend-ui` podem trabalhar em paralelo após esse alinhamento, evitando editar os mesmos arquivos sem coordenação. O backend pode continuar em paralelo nas partes independentes. O coordenador integra e resolve divergências antes de acionar `qa-seguranca` para revisão final.

Cada agente devolve ao coordenador arquivos alterados, contratos ou dependências relevantes, validações e resultados, riscos e pendências; o frontend também identifica mocks e o worker descreve alterações de infraestrutura. O coordenador encaminha esses handoffs e o escopo integrado ao QA. Achados retornam ao agente responsável para correção e nova verificação. A delegação não substitui as permissões nem as instruções explícitas do usuário.

## Regra de uso das skills de interface e controle de acesso

- Em toda tarefa que criar, alterar ou revisar telas, componentes, navegação, aparência ou experiência de uso, o agente responsável deve localizar e ler a skill `ui-ux-pro-max` antes de agir. Procure nas skills disponíveis no ambiente, incluindo `.agents/skills`, `.claude/skills` e o diretório de skills do usuário; use o `SKILL.md` encontrado e seus recursos aplicáveis ao projeto web Next.js. Aplique suas orientações ao design, à responsividade, à acessibilidade e à verificação da interface, respeitando `PLANO_INTERFACE.md` e instruções explícitas do usuário.
- Ao implementar ou revisar autorização, permissões, acesso a recursos ou isolamento entre sessões, o agente responsável deve localizar e ler `controle-acesso-clean-architecture/SKILL.md` e suas referências pertinentes. Modele a política conforme os requisitos existentes, valide a autorização no servidor e mantenha regras testáveis em casos de uso, sem confiar em controles visuais ou somente em middleware. Verifique acesso permitido e negado, inclusive entre sessões.
- O painel admin e o CRM são visões da própria sessão demo; não criar papéis, contas ou permissões de produção sem uma solicitação explícita. Quando uma regra de acesso necessária não estiver definida nos planos ou na conversa, peça esclarecimento antes de inventá-la.
- O coordenador deve incluir essas instruções no escopo delegado a `frontend-ui`, `backend-dados` ou `qa-seguranca`, conforme a tarefa. Em tarefas apenas de interface, a skill de controle de acesso é necessária somente se houver trabalho sobre autorização ou dados protegidos.
- Se uma skill necessária não estiver disponível, informe qual está ausente e a limitação; não alegue tê-la usado. Ao concluir, indique as skills efetivamente aplicadas e as verificações realizadas.

## Gerenciador de pacotes

Use pnpm neste projeto, com `pnpm-lock.yaml` versionado e `pnpm install --frozen-lockfile` em builds reproduzíveis. Use versões estáveis e compatíveis de Node.js, pnpm e dependências; evite versões prévias. Após instalar ou alterar dependências, execute `pnpm audit`, aplique correções com `pnpm audit --fix` quando a versão instalada suportar, revise os efeitos e repita auditoria e verificações relevantes. Se o comando não estiver disponível, atualize as dependências vulneráveis ou use overrides adequados; informe falhas e riscos remanescentes. Não misture gerenciadores ou lockfiles.
