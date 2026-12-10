# Capstone_Design_Project1
ontology_safety_ai_agent

## 온톨로지 통합 (2026-10-16)

엑셀 → Neo4j 적재 파이프라인은 `ontology/`, 탐색 API는 `backend/ontology_api.py` 변경사항은 `docs/ontology-integration.md`

## SIF 챗봇

온톨로지·벡터 채팅의 실행 및 검증 방법은 [백엔드 안내](backend/README.md#sif-rag-chatbot)를 참고하세요.

## Docker Compose로 배포

Docker와 Compose가 설치된 서버에서 다음 명령을 실행합니다. 루트의 `.env`에 Neo4j 비밀번호를 설정하고, 두 채팅을 사용하려면 Upstage 생성 및 임베딩 키를 입력합니다.

```bash
umask 077
cp .env.example .env
mkdir -p local-db
chmod 755 local-db
```

기존 벡터 인덱스를 사용할 경우 현재 워크북과 임베딩 모델 설정으로 만든 `sif-construction.npz`를 `local-db/`에 복사합니다. API 컨테이너의 UID 10001이 파일을 읽을 수 있어야 합니다. 위 명령으로 디렉터리 접근을 허용하고, 복사한 인덱스 파일의 권한은 `chmod 644 local-db/sif-construction.npz`로 설정합니다. 인덱스 없이도 웹과 온톨로지 조회는 실행됩니다.

```bash
docker compose config --quiet
docker compose build
docker compose up -d --wait neo4j
docker compose run --rm api python /app/ontology/ingest.py load /app/ontology/SIF_20260401.xlsx --out /tmp/sif-preview
docker compose up -d --wait
```

엑셀 적재는 초기 구성과 데이터 갱신 시 실행합니다. 서비스 재기동은 기존 Neo4j 볼륨을 재사용합니다. 기존 데이터가 든 볼륨을 유지하려면 `docker compose down`을 사용합니다. 이미 초기화한 Neo4j의 암호를 바꿀 때는 DB 안에서 암호를 변경한 뒤 `.env`를 갱신합니다.

벡터 인덱스를 다시 만들려면 임베딩 키를 설정한 뒤 다음을 실행합니다. 이 명령은 임베딩 API를 호출합니다.

```bash
docker compose run --rm --no-deps --user "$(id -u):$(id -g)" \
  --volume "$PWD/local-db:/app/local-db" api python vector_index.py
chmod 644 local-db/sif-construction.npz
docker compose restart api
```

기본 웹 주소는 `http://127.0.0.1:8080`입니다. 포트를 변경하려면 `.env`의 `WEB_PORT`를 설정합니다. 서버 외부에서 접속할 때는 HTTPS 리버스 프록시가 이 주소로 전달하도록 구성합니다. 팀 전용이면 프록시에서 접근 인증을 설정합니다.

```bash
curl --fail http://127.0.0.1:8080/api/health
curl --fail http://127.0.0.1:8080/api/graph/health
docker compose ps
```

첫 응답의 `upstage_configured`와 `vector_status`를 확인합니다. 두 채팅을 사용하려면 각각 `true`와 `ready`여야 합니다. 두 번째 요청에서 Neo4j 연결 상태를 확인하고, 화면에서 사례를 열어 그래프와 채팅을 확인합니다.
