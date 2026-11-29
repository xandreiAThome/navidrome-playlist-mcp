#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { loadConfig } from './config.ts';
import { createApp } from './app.ts';
import { createMcpServer } from './mcp/server.ts';

async function serve() {
  try {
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

const USAGE = `Usage: navidrome-playlist-mcp [command]

With no command, runs the MCP server over stdio for an MCP client to start.

Commands:
  setup        Configures the server and installs it into MCP clients.
               Run \`navidrome-playlist-mcp setup --help\` for its options.

Options:
  -h, --help   Prints this help.`;

// With no subcommand the process is the stdio server, as existing client configs expect.
// Those configs never pass --help, so handling it first leaves server startup unchanged.
if (process.argv[2] === '--help' || process.argv[2] === '-h') {
  process.stdout.write(`${USAGE}\n`);
} else if (process.argv[2] === 'setup') {
  const { main } = await import('./setup/main.ts');
  process.exitCode = await main(process.argv.slice(3));
} else await serve();
