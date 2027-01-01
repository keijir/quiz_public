// 道具の 出しかたを そろえる 層。Agent は listTools / callTool しか 知らない。
// 将来 MCP などを つなぐ ときは、おなじ 2つの 関数を もつ ものを 足す。

/** クイズの 操作（Action Registry）を 道具として 出す */
export function createLocalQuizToolProvider(registry) {
  return {
    /** いま 実行できる ものだけ */
    async listTools() {
      return registry.list().map(({ name, description, parameters }) => ({ name, description, parameters }));
    },
    callTool: (name, args, ctx) => registry.execute(name, args, ctx),
  };
}
