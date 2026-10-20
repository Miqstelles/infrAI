# Chat principal

O caminho `/` concentra descoberta da ideia, stack manual, conexão e escolha do repositório, indexação, conversa com o consultor, revisão/aprovação e entrega. Diagrama, recursos, Terraform e codebase são artefatos na conversa. A barra lateral retoma projetos; em telas estreitas, o botão de histórico abre a mesma lista.

A URL registra o contexto sem trocar a página, usando o History API integrado ao App Router:

- `/?projeto=<id>`: conversa e proposta do projeto.
- `/?projeto=<id>&entrega=codebase`: conversa com a entrega aberta, inclusive após recarregar.
- `/?fluxo=codigo`: escolha e autorização de leitura do repositório.
- `/?fluxo=stack`: retoma a ideia salva pelo formulário antigo e mostra a stack no chat.
- `corrigir`, `publication`, `github` e `account` preservam os retornos de correção/autorização.

Os caminhos antigos de projeto, indexação, ideia e codebase redirecionam para o contexto correspondente no chat. Os componentes de proposta e entrega mantêm seus clientes de API e suas regras de versão, validação, consentimento e publicação. A stack manual é enviada tanto na descrição do projeto quanto no pedido inicial; os retries reutilizam essa escolha.

A autorização de publicação no GitHub abre uma janela auxiliar. Um canal com identificador aleatório e prazo de validade devolve o resultado à conversa original, inclusive em navegadores que removem `window.opener`. Só uma aba marcada como janela auxiliar se fecha automaticamente. Cancelamento e falha retornam para a revisão; a janela principal permanece aberta. Se o navegador bloquear a janela, o chat informa como tentar novamente.

A descoberta local anterior continua sem criar projeto ou chamar GLM. A mudança não adiciona streaming de tokens nem altera as filas da API.

## Perguntas antes da proposta

O consultor inicia o levantamento sem ferramentas de proposta disponíveis. Ele consulta o contexto da ideia ou do repositório e usa `perguntar_ao_usuario` para fazer uma pergunta objetiva. Essa ação encerra o turno imediatamente; mesmo um lote contendo pergunta e proposta executa somente a pergunta.

O usuário responde no mesmo compositor. O histórico persiste a pergunta e um resumo acumulado das respostas, reutilizado nos próximos turnos. A IA pergunta apenas sobre lacunas essenciais, uma por vez, antes de propor os recursos. Se a resposta final ainda fizer uma pergunta, o rascunho é retirado e essa pergunta aparece para o usuário. A confirmação e a entrega só ficam disponíveis para uma proposta sem perguntas pendentes.

O fluxo atual apresenta somente arquitetura técnica. O consultor não recebe ferramentas de catálogo/cotação, não pede orçamento e não mostra estimativas na interface ou nos novos relatórios gerados. Os contratos antigos continuam disponíveis internamente para ler propostas já existentes.

## Validação local

Use Node >=22.12.0 e pnpm 10.29.3.

```sh
pnpm test:chat
pnpm test:codebase-setup
pnpm test:diagrams
pnpm --filter @infrai/web typecheck
pnpm --filter @infrai/web build
pnpm demo
```

A demonstração usa autenticação, projetos, indexação, geração e publicação fictícios em memória. Seus endpoints de codebase não acessam GLM, GitHub ou infraestrutura real. Entre com “Continuar com GitHub” na demonstração, importe um repositório ou abra um projeto da barra lateral, aprove e revise a entrega. Confira também a stack manual, recarga com entrega aberta, retorno da janela auxiliar, mensagens com Shift+Enter e o histórico em tela estreita. A publicação real exige validação em um ambiente conectado.
