# apps/web: frontend

Uma única aplicação Next.js (App Router), com um _route group_ e um layout por área. A API está na **mesma origem** (`/api`, atrás do Caddy): sem CORS, e os cookies vão sozinhos.

## Áreas

| Route group | Rota                       | Quem                       | Notas                                                                                                          |
| ----------- | -------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `(online)`  | `/[org]/[loja]`, `/o/[id]` | Cliente                    | Menu renderizado no servidor e revalidado em `menu.published`; carrinho em `localStorage` por loja             |
| `(kiosk)`   | `/kiosk`                   | Quiosque emparelhado       | Alvos de toque ≥ 64 px; inatividade 60 s / 75 s; PT/EN; modo acessível; Service Worker; Fullscreen e Wake Lock |
| `(pos)`     | `/pos`                     | Caixa                      | Grelha de produtos, filas "por pagar" e "prontos", atalhos de teclado                                          |
| `(kitchen)` | `/kitchen`                 | KDS emparelhado ou cozinha | Modo posição ou montagem; drag and drop, toque e **só teclado**; temporizadores num Web Worker                 |
| `(board)`   | `/board`                   | Ecrã de estado             | Só leitura; WebAudio e SpeechSynthesis para anunciar números                                                   |
| `(admin)`   | `/admin`                   | Organização e loja         | Mostra o que as permissões efetivas permitem                                                                   |
| —           | `/pair`                    | Ecrã por emparelhar        | Mostra o código em grande e espera pelo SSE `pairing.approved`                                                 |

## Dados e tempo real

- **Cliente HTTP tipado** a partir de `packages/contract`. Nada de `fetch` solto com tipos escritos à mão.
- **Tempo real:** o hook `useChannel(channels)` abre **uma** ligação SSE por ecrã (vários canais), aplica os eventos a uma store local que começou com um carregamento REST e trata o `resync`.
- Os ecrãs operacionais (quiosque, caixa, KDS, ecrã de estado) são _client components_. O menu online público é _server component_.
- O browser nunca envia preços nem totais: só ids de produtos e opções, e quantidades.

## UI

- **Tailwind CSS 4.** Os design tokens (cores, raios, tipografia, espaços) estão em `packages/ui/src/styles/theme.css`. Nada de cores ou tamanhos soltos nas páginas.
- **Primeiro os elementos nativos** (`<button>`, `<dialog>`, `<select>`, `<details>`, `<input>`). Para o resto, **shadcn/ui** (sobre Base UI), gerado em `packages/ui`. Lê os ficheiros gerados antes de os usar.
- **Proibido:** `<div onClick>`, e componentes feitos à mão que prendam o foco, tratem o teclado ou mantenham ARIA.
- Os toasts e os avisos de tempo real são regiões live (shadcn).
- **Cada ecrã tem de ter:** foco visível, navegação completa por teclado, contraste AA e zero violações graves no axe.
- **Ao fazer UI, verifica o resultado:** corre a app e tira capturas com o Playwright nos tamanhos de cada dispositivo (telemóvel 390×844, quiosque 1080×1920, KDS 1920×1080, TV 1920×1080), olha para elas e corrige antes de dar por terminado.

## Testes

- Playwright em `e2e/`, com um contexto de browser por dispositivo (quiosque, caixa, KDS de posição, KDS de montagem, ecrã de estado).
- Esperar sempre por estados visíveis (`expect(locator).toHaveText(...)`) e nunca por tempos fixos.
- Seletores por papel e nome acessível (`getByRole`). Se não há papel acessível, o problema é o HTML.
