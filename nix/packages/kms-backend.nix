{ pkgs }:
let
  lib = pkgs.lib;
  backendSrc = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [
      ../../app
      ../../alembic
      ../../alembic.ini
      ../../docs/openapi.yaml
    ];
  };
  python = pkgs.python313.withPackages (ps: with ps; [
    alembic
    argon2-cffi
    boto3
    email-validator
    fastapi
    httpx
    jsonschema
    mako
    openapi-core
    openpyxl
    passlib
    pgvector
    psycopg2
    pydantic
    pydantic-settings
    pyjwt
    pypdf
    python-docx
    python-dotenv
    python-multipart
    python-pptx
    pyyaml
    referencing
    sqlalchemy
    starlette
    uvicorn
    werkzeug
  ]);
in
pkgs.stdenvNoCC.mkDerivation {
  pname = "kms-backend";
  version = "0.1.0";
  src = backendSrc;
  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/kms $out/bin
    cp -r app alembic $out/lib/kms/
    cp alembic.ini $out/lib/kms/
    mkdir -p $out/lib/kms/docs
    cp docs/openapi.yaml $out/lib/kms/docs/openapi.yaml
    cat > $out/bin/kms-api <<WRAPPER
    #!${pkgs.runtimeShell} -e
    cd $out/lib/kms
    export PYTHONPATH=$out/lib/kms/app
    exec ${python}/bin/python $out/lib/kms/app/start.py "\$@"
    WRAPPER
    cat > $out/bin/kms-worker <<WRAPPER
    #!${pkgs.runtimeShell} -e
    cd $out/lib/kms
    export PYTHONPATH=$out/lib/kms/app
    exec ${python}/bin/python $out/lib/kms/app/worker.py "\$@"
    WRAPPER
    cat > $out/bin/kms-cleanup <<WRAPPER
    #!${pkgs.runtimeShell} -e
    cd $out/lib/kms
    export PYTHONPATH=$out/lib/kms/app
    exec ${python}/bin/python $out/lib/kms/app/cleanup_files.py "\$@"
    WRAPPER
    chmod +x $out/bin/kms-api $out/bin/kms-worker $out/bin/kms-cleanup
    runHook postInstall
  '';
  meta = {
    description = "KMS FastAPI backend and indexing worker";
    platforms = lib.platforms.linux;
  };
}
