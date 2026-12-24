---
trigger: always_on
description: Uso das skills de UI/UX e controle de acesso na demo da clínica.
---

# Skills de interface e controle de acesso

- Para criar, alterar ou revisar telas, componentes, navegação, visual ou experiência, localize e leia a skill `ui-ux-pro-max` e aplique seu fluxo e suas orientações ao projeto web Next.js. Consulte `PLANO_INTERFACE.md` e verifique responsividade, acessibilidade e estados da interface.
- Para implementar ou revisar autorização, permissões, proteção de recursos ou isolamento entre sessões, localize e leia `controle-acesso-clean-architecture/SKILL.md` e suas referências pertinentes. Defina regras testáveis nos casos de uso e valide acesso no servidor; não dependa apenas da interface ou de middleware.
- Procure as skills disponíveis em `.agents/skills`, `.claude/skills` e diretórios de skills do ambiente. Se uma skill não estiver disponível, informe a limitação e não afirme tê-la usado.
- O coordenador deve transmitir a regra ao delegar ao `frontend-ui`, `backend-dados` ou `qa-seguranca`, conforme o escopo. Uma tarefa puramente visual não exige a skill de controle de acesso.
- Preserve o escopo dos planos: admin e CRM são visões demonstrativas da própria sessão; não invente papéis ou contas de produção. Caso uma regra de acesso necessária não esteja definida, esclareça-a com o usuário.
- Na entrega, informe as skills efetivamente aplicadas e as verificações realizadas. Instruções explícitas do usuário têm prioridade sobre as orientações da skill.
