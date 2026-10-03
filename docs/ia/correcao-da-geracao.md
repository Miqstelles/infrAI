# Revisão de falhas de geração

As telas de entrega do Terraform e da codebase apresentam a causa e o próximo passo em linguagem simples. Códigos e diagnósticos internos continuam disponíveis no servidor, sem aparecer na mensagem de erro do usuário.

Falhas conhecidas de configuração oferecem **Revisar com a IA**. O botão abre o chat do projeto com um pedido preparado para o problema encontrado. O usuário revisa e envia; clicar no botão não chama a IA, altera a proposta, gera arquivos nem publica a entrega.

Quando já há uma mensagem digitada, o pedido de correção é acrescentado ao texto. Se a soma exceder o limite do chat, o texto existente é mantido e a interface orienta o usuário a enviar ou reduzir a mensagem antes de preparar a correção.

Na codebase, a navegação transporta somente o código conhecido da falha. O chat transforma esse identificador em um pedido fixo e remove o parâmetro da URL. Valores de credenciais e diagnósticos recebidos do servidor nunca são copiados para o pedido.

Falhas do serviço, limites de requisições, conexão e erros desconhecidos recebem orientação própria, sem sugerir que o consultor possa consertar o ambiente do servidor.
