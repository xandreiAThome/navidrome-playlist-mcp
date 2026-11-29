#!/usr/bin/env node
// Server modules are imported on demand, so `--help` and `setup` never load them.
async function serve() {
  try {
    const [{ StdioServerTransport }, { loadConfig }, { createApp }, { createMcpServer }] =
      await Promise.all([
        import('@modelcontextprotocol/server/stdio'),
        import('./config.ts'),
        import('./app.ts'),
        import('./mcp/server.ts'),
      ]);
    const service = createApp(loadConfig());
    const server = createMcpServer(service);
    let closed = false;
    const close = () => {
      if (!closed) {
        closed = true;
        service.close();
      }
    };
    server.server.onclose = close;
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        close();
        process.exit(0);
      });
    }
    await server.connect(new StdioServerTransport());
  } catch {
    // Never print raw startup errors: URLs, passwords, and local paths may occur.
    process.stderr.write(
      'Unable to start navidrome-mcp. Check local configuration and database access; see README.md.\n',
    );
    process.exitCode = 1;
  }
}

const CLI_USAGE = `Usage: navidrome-playlist-mcp [command]

With no command, runs the MCP server over stdio for an MCP client to start.

Commands:
  setup        Configures the server and installs it into MCP clients.
               Run \`navidrome-playlist-mcp setup --help\` for its options.

Options:
  -h, --help   Prints this help.`;

// With no subcommand the process is the stdio server, as existing client configs expect.
// Those configs never pass --help, so handling it first leaves server startup unchanged.
if (process.argv[2] === '--help' || process.argv[2] === '-h') {
  process.stdout.write(`${CLI_USAGE}\n`);
} else if (process.argv[2] === 'setup') {
  const { main } = await import('./setup/main.ts');
  process.exitCode = await main(process.argv.slice(3));
} else await serve();
