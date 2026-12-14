{
  description = "KMS — reproducible dev shells for the FastAPI backend and the React frontend";

  # Pinned revision so `nix flake lock`, a fresh `nix develop` and CI resolve the
  # same nixpkgs. Bump deliberately and re-run `nix flake lock`.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/a349d4b3ce421fa2a68b233bf13609665ebf0884";

  outputs = { self, nixpkgs }:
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
      # SCSS and the Playwright test runner come from frontend/package-lock.json;
      # the browser build itself is handled by playwright-fhs below.
      frontendPackages = pkgs: [
        pkgs.nodejs_24
      ];

      # python3 is 3.12 — the interpreter .github/workflows/tests.yml runs, so
      # `just be-install` creates a CI-matching venv. The API image runs 3.13;
      # it is exported as KMS_PYTHON_313 rather than added to PATH, because two
      # Python packages cannot both own bin/python3 in one profile.
      backendPackages = pkgs: [
        pkgs.python312
        pkgs.python312Packages.pip  # pip/venv; project dependencies belong in .venv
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
      # runtime library set plus Node 24/npm, so the whole `npm run e2e` run (test
      # runner, browser, and the Vite web server Playwright starts) happens inside
      # one FHS root. The runScript is bash, so `kms-playwright-fhs -c '<command>'`
      # works; $HOME is bound, so Playwright reuses ~/.cache/ms-playwright.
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
    in
    {
      packages = nixpkgs.lib.genAttrs linuxSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
        in
        {
          # `nix build .#playwright-fhs` → ./result/bin/kms-playwright-fhs
          playwright-fhs = playwrightFhs pkgs;
        });

      devShells = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          playwrightWrapper = playwrightFhsPath pkgs system;
        in
        {
          # Node 24/npm 11 + just/git: install, typecheck, lint, build, unit tests
          # and generation. KMS_PLAYWRIGHT_FHS points at the FHS browser sandbox
          # that `just fe-e2e` runs the browser specs through.
          frontend = devShell pkgs frontendPackages {
            KMS_PLAYWRIGHT_FHS = playwrightWrapper;
            shellHook = ''
              echo "KMS frontend shell — node $(node --version), npm $(npm --version)"
              echo "Playwright sandbox: ''${KMS_PLAYWRIGHT_FHS:-unavailable on this platform}"
              echo "Recipes: just --list  (nix develop .#frontend --command just fe-test)"
            '';
          };

          # Python 3.12 + just/git + psql + docker compose: venv creation, backend
          # tests on the disposable PostgreSQL/pgvector harness, codegen venv.
          backend = devShell pkgs backendPackages {
            KMS_PYTHON_313 = "${pkgs.python313}/bin/python3.13";
            shellHook = ''
              echo "KMS backend shell — $(python3 --version), $(psql --version)"
              echo "python3 is the CI interpreter; the API image interpreter is \$KMS_PYTHON_313"
              echo "Recipes: just --list  (nix develop .#backend --command just be-test)"
            '';
          };

          # Both toolchains, for `just gen`, `just gen-check`, `just check` and the
          # disposable E2E stack recipes.
          default = devShell pkgs allPackages {
            KMS_PYTHON_313 = "${pkgs.python313}/bin/python3.13";
            KMS_PLAYWRIGHT_FHS = playwrightWrapper;
            shellHook = ''
              echo "KMS shell — node $(node --version), $(python3 --version), $(psql --version)"
              echo "Recipes: just --list  (nix develop --command just check)"
            '';
          };
        });
    };
}
