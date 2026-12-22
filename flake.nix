{
  description = "KMS — reproducible dev shells and NixOS deployment for the FastAPI backend and React frontend";

  inputs = {
    # Pinned revision so `nix flake lock`, a fresh `nix develop`, CI and the
    # NixOS host resolve the same nixpkgs. Bump deliberately and re-run lock.
    nixpkgs.url = "github:NixOS/nixpkgs/a349d4b3ce421fa2a68b233bf13609665ebf0884";
    nixpkgs-stable.url = "github:NixOS/nixpkgs/nixos-26.11";
    deploy-rs = {
      url = "github:serokell/deploy-rs";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    sops-nix = {
      url = "github:Mic92/sops-nix";
      inputs.nixpkgs.follows = "nixpkgs-stable";
    };
  };

  outputs = { self, nixpkgs, nixpkgs-stable, deploy-rs, sops-nix, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      # buildFHSEnv is Linux-only, so the Playwright sandbox is packaged for Linux.
      linuxSystems = [ "x86_64-linux" "aarch64-linux" ];

      # Tools every shell needs: the command runner, git, and a CA bundle so
      # npm/pip/git HTTPS fetches work on NixOS, where /etc/ssl is not populated.
      commonPackages = pkgs: [
        pkgs.just
        pkgs.git
        pkgs.cacert
      ];

      # Node 24 / npm 11 are the versions frontend/package.json engines require.
      frontendPackages = pkgs: [
        pkgs.nodejs_24
      ];

      # python3 is 3.13 — the same minor as the API image.
      backendPackages = pkgs: [
        pkgs.python313
        pkgs.python313Packages.pip  # pip/venv; project dependencies belong in .venv
        pkgs.postgresql             # psql/pg_isready for the disposable pgvector harness
        pkgs.docker-client          # docker CLI for the disposable container/Compose harness
        pkgs.docker-compose
      ];

      allPackages = pkgs: frontendPackages pkgs ++ backendPackages pkgs;

      devShell = pkgs: packageSet: extra:
        pkgs.mkShell ({
          buildInputs = commonPackages pkgs ++ packageSet pkgs;
          shellHook = ''
            # NixOS does not populate /etc/ssl; tools that read SSL_CERT_FILE need
            # the CA bundle from buildInputs to verify npm/pip/git HTTPS fetches.
            export SSL_CERT_FILE="${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt"
          '' + (extra.shellHook or "");
        } // removeAttrs extra [ "shellHook" ]);

      # Playwright's downloaded Chromium is an FHS binary: on NixOS it cannot load
      # its dynamic loader or shared libraries. This sandbox supplies the Chromium
      # runtime library set plus Node 24/npm, so the whole `npm run e2e` run
      # happens inside one FHS root.
      playwrightLibraries = p: with p; [
        alsa-lib
        at-spi2-atk
        at-spi2-core
        atk
        cairo
        cups
        dbus
        expat
        fontconfig
        freetype
        glib
        gtk3
        harfbuzz
        libdrm
        libgbm
        libglvnd
        libX11
        libXcomposite
        libXdamage
        libXext
        libXfixes
        libXrandr
        libXrender
        libxcb
        libxkbcommon
        libxshmfence
        nspr
        nss
        pango
        systemd  # libudev.so.1
        zlib
      ];

      playwrightFhs = p: p.buildFHSEnv {
        name = "kms-playwright-fhs";
        targetPkgs = target: playwrightLibraries target ++ (with target; [ nodejs_24 bash coreutils ]);
        runScript = "bash";
      };

      # Absolute wrapper path handed to the shells; empty outside Linux.
      playwrightFhsPath = pkgs: system:
        nixpkgs.lib.optionalString pkgs.stdenv.hostPlatform.isLinux
          "${self.packages.${system}.playwright-fhs}/bin/kms-playwright-fhs";

      mkKmsPackages = system:
        let pkgs = import nixpkgs { inherit system; };
        in {
          # `nix build .#playwright-fhs` → ./result/bin/kms-playwright-fhs
          playwright-fhs = playwrightFhs pkgs;
          kms-frontend = import ./nix/packages/kms-frontend.nix { inherit pkgs; };
          kms-backend = import ./nix/packages/kms-backend.nix { inherit pkgs; };
        };

      # NixOS host and production packages track the latest stable NixOS release.
      mkStableKmsPackages = system:
        let pkgs = import nixpkgs-stable { inherit system; };
        in {
          kms-frontend = import ./nix/packages/kms-frontend.nix { inherit pkgs; };
          kms-backend = import ./nix/packages/kms-backend.nix { inherit pkgs; };
        };

      stableX86 = mkStableKmsPackages "x86_64-linux";
    in
    {
      packages = nixpkgs.lib.genAttrs linuxSystems (system: {
        playwright-fhs = (mkKmsPackages system).playwright-fhs;
        kms-frontend = (mkStableKmsPackages system).kms-frontend;
        kms-backend = (mkStableKmsPackages system).kms-backend;
      });

      nixosConfigurations.kms-prod = nixpkgs-stable.lib.nixosSystem {
        system = "x86_64-linux";
        specialArgs = {
          kmsPackages = {
            frontend = stableX86.kms-frontend;
            backend = stableX86.kms-backend;
          };
        };
        modules = [
          sops-nix.nixosModules.sops
          ./nix/hosts/kms-prod
          ./nix/modules/kms.nix
        ];
      };

      deploy = import ./nix/deploy.nix { inherit self deploy-rs; };

      checks.x86_64-linux = deploy-rs.lib.x86_64-linux.deployChecks self.deploy;

      apps.x86_64-linux.deploy = {
        type = "app";
        program = "${(import nixpkgs { system = "x86_64-linux"; }).deploy-rs}/bin/deploy";
      };

      devShells = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          playwrightWrapper = playwrightFhsPath pkgs system;
        in
        {
          # Node 24/npm 11 + just/git: install, typecheck, lint, build, unit tests
          # and generation. KMS_PLAYWRIGHT_FHS points at the FHS browser sandbox.
          frontend = devShell pkgs frontendPackages {
            KMS_PLAYWRIGHT_FHS = playwrightWrapper;
            shellHook = ''
              echo "KMS frontend shell — node $(node --version), npm $(npm --version)"
              echo "Playwright sandbox: ''${KMS_PLAYWRIGHT_FHS:-unavailable on this platform}"
              echo "Recipes: just --list  (nix develop .#frontend --command just fe-test)"
            '';
          };

          # Python 3.13 + just/git + psql + docker compose: venv creation, backend
          # tests on the disposable PostgreSQL/pgvector harness, codegen venv.
          backend = devShell pkgs backendPackages {
            shellHook = ''
              echo "KMS backend shell — $(python3 --version), $(psql --version)"
              echo "python3 matches the API image interpreter (3.13)"
              echo "Recipes: just --list  (nix develop .#backend --command just be-test)"
            '';
          };

          # Both toolchains, for `just gen`, `just gen-check`, `just check` and the
          # disposable E2E stack recipes.
          default = devShell pkgs allPackages {
            KMS_PLAYWRIGHT_FHS = playwrightWrapper;
            shellHook = ''
              echo "KMS shell — node $(node --version), $(python3 --version), $(psql --version)"
              echo "Recipes: just --list  (nix develop --command just check)"
            '';
          };
        });
    };
}
