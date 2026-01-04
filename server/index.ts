import Fastify, {
    FastifyReply,
    FastifyRequest,
    FastifyServerFactory,
    FastifyServerFactoryHandler,
    RawServerDefault
} from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyMiddie from "@fastify/middie";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
import { createBareServer } from "@tomphttp/bare-server-node";

//@ts-ignore this is created at runtime. No types associated w/it
import { handler as astroHandler } from "../dist/server/entry.mjs";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { rewriteSetCookieHeaders } from "./cookie-rewrite.js";

const bareServer = createBareServer("/bare/", {
    connectionLimiter: {
        // Optimized for sites with heavy cookies and complex browser services
        maxConnectionsPerIP: parseInt(process.env.BARE_MAX_CONNECTIONS_PER_IP as string) || 1000,
        windowDuration: parseInt(process.env.BARE_WINDOW_DURATION as string) || 60,
        blockDuration: parseInt(process.env.BARE_BLOCK_DURATION as string) || 30
    }
});

// Track active connections for graceful shutdown
const activeConnections = new Set<Socket>();

const serverFactory: FastifyServerFactory = (
    handler: FastifyServerFactoryHandler
): RawServerDefault => {
    const server = createServer({
        // Increase header size limit for sites with heavy cookies
        maxHeaderSize: 65536, // 64KB for heavy cookie sites
        // Enable keep-alive for better connection stability
        keepAlive: true,
        keepAliveTimeout: 65000, // 65 seconds
        // Increase timeout for long-running requests
        requestTimeout: 180000 // 180 seconds for complex sites
    });

    server
        .on("connection", (socket: Socket) => {
            // Track connections for graceful shutdown
            activeConnections.add(socket);
            socket.on("close", () => {
                activeConnections.delete(socket);
            });
        })
        .on("request", (req: IncomingMessage, res: ServerResponse) => {
            try {
                if (bareServer.shouldRoute(req)) {
                    bareServer.routeRequest(req, res);
                } else {
                    handler(req, res);
                }
            } catch (error) {
                console.error("Error handling request:", error);
                if (!res.headersSent) {
                    res.statusCode = 500;
                    res.end("Internal Server Error");
                }
            }
        })
        .on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
            try {
                if (bareServer.shouldRoute(req)) {
                    bareServer.routeUpgrade(req, socket, head);
                } else if (req.url?.endsWith("/wisp/") || req.url?.endsWith("/adblock/")) {
                    console.log("WebSocket upgrade:", req.url);
                    wisp.routeRequest(req, socket, head);
                }
            } catch (error) {
                console.error("Error handling WebSocket upgrade:", error);
                socket.destroy();
            }
        })
        .on("error", (error) => {
            console.error("Server error:", error);
        })
        .on("clientError", (error: Error, socket: Socket) => {
            console.error("Client error:", error);
            if (!socket.destroyed) {
                socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
            }
        });

    return server;
};

const app = Fastify({
    logger: process.env.LOG_LEVEL === "debug" || process.env.NODE_ENV === "development",
    ignoreDuplicateSlashes: true,
    ignoreTrailingSlash: true,
    serverFactory: serverFactory,
    // Increase body size limits for sites with heavy data
    bodyLimit: 16777216, // 16MB for heavy sites
    // Improve connection handling
    connectionTimeout: 180000, // 180 seconds
    keepAliveTimeout: 65000, // 65 seconds
    // Enable trust proxy for proper IP handling behind reverse proxies
    trustProxy: true,
    // Improve request handling
    maxParamLength: 500
});

// Register cookie plugin for better cookie handling
await app.register(fastifyCookie, {
    parseOptions: {}
});

await app.register(fastifyStatic, {
    root: fileURLToPath(new URL("../dist/client", import.meta.url))
});

await app.register(fastifyMiddie);

// Add cookie rewrite hook for proxy responses
app.addHook("onSend", async (request: FastifyRequest, reply: FastifyReply, payload) => {
    // Only apply to proxy routes
    const isProxyRoute = request.url.startsWith("/~/uv/") || request.url.startsWith("/~/scramjet/");

    if (isProxyRoute) {
        const setCookieHeaders = reply.getHeader("set-cookie");

        if (setCookieHeaders) {
            try {
                // Determine proxy prefix
                const proxyPrefix = request.url.startsWith("/~/uv/") ? "/~/uv" : "/~/scramjet";
                const proxyHost = request.hostname;

                // Rewrite the cookies
                const rewrittenCookies = rewriteSetCookieHeaders(
                    setCookieHeaders as string | string[],
                    request.url,
                    proxyHost,
                    proxyPrefix
                );

                // Set the rewritten cookies
                if (rewrittenCookies.length > 0) {
                    reply.header("set-cookie", rewrittenCookies);
                }
            } catch (error) {
                console.error("Error rewriting cookies:", error);
                // Don't fail the request if cookie rewriting fails
            }
        }
    }

    return payload;
});

await app.use(astroHandler);

app.setNotFoundHandler((req, res) => {
    res.redirect("/404");
});

// Add error handler for better error handling
app.setErrorHandler((error, request, reply) => {
    console.error("Fastify error:", error);
    reply.status(error.statusCode || 500).send({
        error: "Internal Server Error",
        message: process.env.NODE_ENV === "development" ? error.message : "An error occurred"
    });
});

const port = parseInt(process.env.PORT as string) || parseInt("8080");

// Graceful shutdown handler
let isShuttingDown = false;
const gracefulShutdown = async (signal: string) => {
    // Prevent multiple shutdown attempts
    if (isShuttingDown) {
        console.log("Shutdown already in progress...");
        return;
    }
    isShuttingDown = true;

    console.log(`\nReceived ${signal}. Starting graceful shutdown...`);

    // Set a timeout to force exit if shutdown takes too long
    const forceExitTimeout = setTimeout(() => {
        console.error("Shutdown timed out, forcing exit");
        process.exit(1);
    }, 10000); // 10 second timeout

    // Close server to stop accepting new connections
    try {
        await app.close();
        console.log("Server closed successfully");
    } catch (error) {
        console.error("Error closing server:", error);
    }

    // Close all active connections
    for (const socket of activeConnections) {
        socket.destroy();
    }
    activeConnections.clear();

    clearTimeout(forceExitTimeout);
    console.log("Graceful shutdown complete");
    process.exit(signal === "uncaughtException" ? 1 : 0);
};

// Register shutdown handlers
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// Handle uncaught errors with graceful shutdown
process.on("uncaughtException", (error) => {
    console.error("Uncaught exception:", error);
    // Use void to handle the async function and ensure cleanup completes
    void gracefulShutdown("uncaughtException").catch((shutdownError) => {
        console.error("Error during shutdown:", shutdownError);
        process.exit(1);
    });
});

process.on("unhandledRejection", (reason, promise) => {
    console.error("Unhandled rejection at:", promise, "reason:", reason);
    // Don't exit on unhandled rejections, just log them
    // These are typically less critical than uncaught exceptions
});

app.listen({ port: port, host: "0.0.0.0" })
    .then(async () => {
        console.log(`Server listening on http://localhost:${port}/`);
        console.log(`Server also listening on http://0.0.0.0:${port}/`);
        console.log(`Connection timeout: 180s, Keep-alive timeout: 65s`);
        console.log(`Max header size: 64KB, Body limit: 16MB`);
        console.log(`Cookie support: enabled`);
    })
    .catch((error) => {
        console.error("Failed to start server:", error);
        process.exit(1);
    });
