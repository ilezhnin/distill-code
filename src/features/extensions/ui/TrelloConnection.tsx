import { type FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Columns2, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { SettingsSection } from "@/shared/ui/settings-section";
import {
  connectTrello,
  disconnectTrello,
  getTrelloConnection,
} from "../api/trello";
import { ConnectionCard } from "./ConnectionCard";

const connectionKey = ["trello-connection"] as const;
const trelloDeveloperUrl = "https://trello.com/apps/admin";
const connectionErrors = [
  "invalidCredentials",
  "permissionDenied",
  "network",
  "storage",
  "timeout",
  "rateLimited",
  "connectionFailed",
] as const;

type ConnectError =
  | (typeof connectionErrors)[number]
  | "credentialsRequired"
  | "openSetupFailed";

export function TrelloConnection() {
  const { t } = useTranslation("settings", { keyPrefix: "trello" });
  const queryClient = useQueryClient();
  const connection = useQuery({
    queryKey: connectionKey,
    queryFn: getTrelloConnection,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [connectError, setConnectError] = useState<ConnectError | null>(null);
  const [disconnectError, setDisconnectError] = useState(false);

  const connect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const apiKey = String(fields.get("apiKey") ?? "").trim();
    const token = String(fields.get("token") ?? "").trim();
    if (!apiKey || !token) {
      setConnectError("credentialsRequired");
      return;
    }
    setBusy("connect");
    setConnectError(null);
    try {
      queryClient.setQueryData(
        connectionKey,
        await connectTrello(apiKey, token),
      );
      setDisconnectError(false);
      setOpen(false);
    } catch (error) {
      setConnectError(
        connectionErrors.find((code) => code === error) ?? "connectionFailed",
      );
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy("disconnect");
    setDisconnectError(false);
    try {
      queryClient.setQueryData(connectionKey, await disconnectTrello());
    } catch {
      setDisconnectError(true);
    } finally {
      setBusy(null);
    }
  };

  const connected = connection.data?.connected === true;
  const statusUnavailable = connection.isError;
  const connectAction = statusUnavailable ? "reconnect" : "connect";
  const actionsDisabled = busy !== null || connection.isFetching;
  return (
    <SettingsSection title={t("section")}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setConnectError(null);
          setOpen(next);
        }}
      >
        <ConnectionCard
          icon={<Columns2 className="size-4" aria-hidden />}
          name="Trello"
          description={t(
            statusUnavailable
              ? "statusErrorDescription"
              : connected
                ? "connectedDescription"
                : "description",
          )}
          badge={
            <Badge variant={statusUnavailable ? "destructive" : "secondary"}>
              {t(
                statusUnavailable
                  ? "statusUnavailable"
                  : connection.isPending
                    ? "checkingStatus"
                    : connected
                      ? "connected"
                      : "disconnected",
              )}
            </Badge>
          }
          action={
            <div className="flex flex-wrap justify-end gap-2">
              {statusUnavailable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={actionsDisabled}
                  onClick={() => void connection.refetch()}
                  feedbackState={connection.isFetching ? "loading" : "idle"}
                  loadingLabel={t("checkingStatus")}
                >
                  {t("retry")}
                </Button>
              ) : null}
              {connected || statusUnavailable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={actionsDisabled}
                  onClick={() => void disconnect()}
                  feedbackState={busy === "disconnect" ? "loading" : "idle"}
                  loadingLabel={t("disconnecting")}
                >
                  {t("disconnect")}
                </Button>
              ) : null}
              {!connected || statusUnavailable ? (
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={connection.isPending || actionsDisabled}
                  >
                    {t(connectAction)}
                  </Button>
                </DialogTrigger>
              ) : null}
            </div>
          }
        />
        <DialogContent size="md" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>
              {t(statusUnavailable ? "reconnectTitle" : "title")}
            </DialogTitle>
            <DialogDescription>{t("setup")}</DialogDescription>
          </DialogHeader>
          <DialogBody asChild>
            <form
              id="trello-connect"
              className="space-y-4"
              onSubmit={(event) => void connect(event)}
            >
              <Button
                type="button"
                variant="link"
                rightIcon={<ExternalLink />}
                onClick={() =>
                  void openUrl(trelloDeveloperUrl).catch(() =>
                    setConnectError("openSetupFailed"),
                  )
                }
              >
                {t("openSetup")}
              </Button>
              <div className="space-y-2">
                <Label htmlFor="trello-api-key">{t("apiKey")}</Label>
                <Input
                  id="trello-api-key"
                  name="apiKey"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={busy !== null}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="trello-token">{t("token")}</Label>
                <Input
                  id="trello-token"
                  name="token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={busy !== null}
                />
              </div>
              {connectError ? (
                <Alert variant="destructive">
                  <AlertDescription>{t(connectError)}</AlertDescription>
                </Alert>
              ) : null}
            </form>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={busy !== null}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              form="trello-connect"
              variant="primary"
              feedbackState={busy ? "loading" : "idle"}
              loadingLabel={t("connecting")}
            >
              {t(connectAction)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {disconnectError ? (
        <Alert variant="destructive">
          <AlertDescription>{t("disconnectFailed")}</AlertDescription>
        </Alert>
      ) : null}
    </SettingsSection>
  );
}
