{ config, pkgs, lib, kmsPackages, ... }:
let
  cfg = config.services.kms;
  backend = kmsPackages.backend;
  frontend = kmsPackages.frontend;
in
{
  options.services.kms = {
    enable = lib.mkEnableOption "KMS knowledge management system";
    domain = lib.mkOption {
      type = lib.types.nonEmptyStr;
      description = "Public hostname served through Cloudflare (punycode).";
    };
    apiPort = lib.mkOption {
      type = lib.types.port;
      default = 8000;
      description = "Loopback port for FastAPI.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.groups.kms = { };
    users.users.kms = {
      isSystemUser = true;
      group = "kms";
      home = "/var/lib/kms";
      createHome = false;
    };

    services.postgresql = {
      enable = true;
      package = pkgs.postgresql_18;
      extensions = ps: [ ps.pgvector ];
      ensureDatabases = [ "kms" ];
      ensureUsers = [
        {
          name = "kms";
          ensureDBOwnership = true;
        }
      ];
      authentication = lib.mkForce ''
        local all all peer
        host all all 127.0.0.1/32 scram-sha-256
        host all all ::1/128 scram-sha-256
      '';
    };

    services.postgresqlBackup = {
      enable = true;
      databases = [ "kms" ];
      startAt = "*-*-* 03:15:00";
      location = "/var/backups/postgresql";
    };

    users.groups.garage = { };
    users.users.garage = {
      isSystemUser = true;
      group = "garage";
      home = "/var/lib/garage";
      createHome = false;
    };

    services.garage = {
      enable = true;
      package = pkgs.garage_2;
      environmentFile = config.sops.templates."garage.env".path;
      logLevel = "warn";
      settings = {
        metadata_dir = "/var/lib/garage/meta";
        data_dir = "/var/lib/garage/data";
        db_engine = "sqlite";
        replication_factor = 1;
        consistency_mode = "consistent";
        rpc_bind_addr = "127.0.0.1:3901";
        rpc_public_addr = "127.0.0.1:3901";
        rpc_secret_file = "env:GARAGE_RPC_SECRET";
        s3_api = {
          s3_region = "ru-central1";
          api_bind_addr = "127.0.0.1:3900";
          root_domain = ".s3.local";
        };
        admin = {
          api_bind_addr = "127.0.0.1:3903";
          admin_token_file = "env:GARAGE_ADMIN_TOKEN";
        };
      };
    };

    systemd.services.garage.serviceConfig = {
      DynamicUser = lib.mkForce false;
      User = "garage";
      Group = "garage";
      ExecStart = lib.mkForce "${pkgs.garage_2}/bin/garage server --single-node --default-bucket";
    };

    sops.templates."garage.env" = {
      content = ''
        GARAGE_RPC_SECRET=${config.sops.placeholder.GARAGE_RPC_SECRET}
        GARAGE_ADMIN_TOKEN=${config.sops.placeholder.GARAGE_ADMIN_TOKEN}
        GARAGE_DEFAULT_ACCESS_KEY=${config.sops.placeholder.S3_ACCESS_KEY}
        GARAGE_DEFAULT_SECRET_KEY=${config.sops.placeholder.S3_SECRET_KEY}
        GARAGE_DEFAULT_BUCKET=kms
      '';
      owner = "root";
      group = "garage";
      mode = "0440";
    };

    sops.templates."kms.env" = {
      content = ''
        SECRET_KEY=${config.sops.placeholder.SECRET_KEY}
        YANDEX_AI_FOLDER_ID=${config.sops.placeholder.YANDEX_AI_FOLDER_ID}
        YANDEX_AI_API_KEY=${config.sops.placeholder.YANDEX_AI_API_KEY}
        DB_HOST=/run/postgresql
        DB_PORT=5432
        DB_USER=kms
        DB_PASSWORD=peer-auth
        DB_NAME=kms
        TOKEN_LIFETIME_MINUTES=30
        TOKEN_ALGORITHM=HS256
        CORS_ORIGINS=[]
        FILE_CLEANUP_DIR=/var/lib/kms/file-cleanup
        OPENAPI_CONTRACT_VALIDATION=false
        AI_ENABLED=true
        AI_PROVIDER=yandex
        AI_LLM_MODEL=yandexgpt-lite/latest
        AI_EMBED_DOC_MODEL=text-embeddings-v2-doc/latest
        AI_EMBED_QUERY_MODEL=text-embeddings-v2-query/latest
        AI_EMBED_DIM=256
        AI_TOP_K=5
        AI_REQUEST_TIMEOUT_SECONDS=90
        S3_ENDPOINT=http://127.0.0.1:3900
        S3_REGION=ru-central1
        S3_ACCESS_KEY=${config.sops.placeholder.S3_ACCESS_KEY}
        S3_SECRET_KEY=${config.sops.placeholder.S3_SECRET_KEY}
        S3_BUCKET=kms
      '';
      owner = "root";
      group = "kms";
      mode = "0440";
    };

    systemd.services.kms-db-init = {
      description = "Ensure KMS PostgreSQL extensions";
      after = [ "postgresql.service" ];
      requires = [ "postgresql.service" ];
      serviceConfig = {
        Type = "oneshot";
        User = "postgres";
        Group = "postgres";
        RemainAfterExit = true;
        ExecStart = "${pkgs.postgresql_18}/bin/psql -d kms -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public'";
      };
    };

    systemd.services.kms-api = {
      description = "KMS FastAPI service";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" "postgresql.service" "kms-db-init.service" "garage.service" ];
      wants = [ "network-online.target" "garage.service" ];
      requires = [ "postgresql.service" "kms-db-init.service" ];
      serviceConfig = {
        Type = "simple";
        User = "kms";
        Group = "kms";
        WorkingDirectory = "${backend}/lib/kms";
        EnvironmentFile = config.sops.templates."kms.env".path;
        ExecStart = "${backend}/bin/kms-api";
        Restart = "on-failure";
        RestartSec = "3";
        StateDirectory = "kms";
        StateDirectoryMode = "0700";
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        NoNewPrivileges = true;
        ReadWritePaths = [ "/var/lib/kms" ];
      };
    };

    systemd.services.kms-worker = {
      description = "KMS indexing worker";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" "postgresql.service" "kms-db-init.service" "garage.service" "kms-api.service" ];
      wants = [ "network-online.target" "garage.service" ];
      requires = [ "postgresql.service" "kms-db-init.service" "kms-api.service" ];
      serviceConfig = {
        Type = "simple";
        User = "kms";
        Group = "kms";
        WorkingDirectory = "${backend}/lib/kms";
        EnvironmentFile = config.sops.templates."kms.env".path;
        ExecStart = "${backend}/bin/kms-worker";
        Restart = "always";
        RestartSec = "5";
        StateDirectory = "kms";
        StateDirectoryMode = "0700";
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        NoNewPrivileges = true;
        ReadWritePaths = [ "/var/lib/kms" ];
      };
    };

    services.caddy = {
      enable = true;
      globalConfig = ''
        auto_https disable_redirects
      '';
      virtualHosts."${cfg.domain}".extraConfig = ''
        handle_path /api/* {
          reverse_proxy 127.0.0.1:${toString cfg.apiPort}
        }
        handle {
          root * ${frontend}
          try_files {path} /index.html
          file_server
        }
      '';
    };
  };
}
