import { invoke } from "@tauri-apps/api/core";

interface TrelloConnection {
  connected: boolean;
}

export function getTrelloConnection(): Promise<TrelloConnection> {
  return invoke("trello_connection");
}

export function connectTrello(
  apiKey: string,
  token: string,
): Promise<TrelloConnection> {
  return invoke("trello_connect", { apiKey, token });
}

export function disconnectTrello(): Promise<TrelloConnection> {
  return invoke("trello_disconnect");
}
