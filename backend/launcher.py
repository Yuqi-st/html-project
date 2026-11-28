"""Start the local workbench and open it when the server is ready."""
import os
import socket
import threading
import webbrowser

import uvicorn


def announce(server, url, stopped):
    while not stopped.wait(0.1):
        if server.started:
            print(f"Lab Assistant is ready: {url}", flush=True)
            print("Keep this window open while using the app.", flush=True)
            if os.environ.get("LAB_NO_BROWSER") != "1":
                try:
                    webbrowser.open(url)
                except (OSError, webbrowser.Error):
                    print(f"Open this address in your browser: {url}", flush=True)
            return


def main():
    host = "127.0.0.1"
    requested = os.environ.get("LAB_PORT")
    try:
        port = int(requested or "8000")
        if not 1 <= port <= 65535:
            raise ValueError()
    except ValueError:
        print("LAB_PORT must be an integer from 1 to 65535.", flush=True)
        return 1

    with socket.socket() as listener:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind((host, port))
        except OSError:
            if requested:
                print(f"Cannot use port {port}. Choose a different LAB_PORT.", flush=True)
                return 1
            print("Port 8000 is in use. Choosing another local port.", flush=True)
            listener.bind((host, 0))
        port = listener.getsockname()[1]
        config = uvicorn.Config("backend.main:app", host=host, port=port)
        server = uvicorn.Server(config)
        stopped = threading.Event()
        worker = threading.Thread(target=announce, args=(server, f"http://{host}:{port}/", stopped), daemon=True)
        worker.start()
        try:
            server.run(sockets=[listener])
        finally:
            stopped.set()
        return 0 if server.started else 1


if __name__ == "__main__":
    raise SystemExit(main())
