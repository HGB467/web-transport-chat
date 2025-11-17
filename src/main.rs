use std::collections::HashMap;

use anyhow::Context;
use anyhow::Result;
use http::HttpServer;
use tracing::error;
use tracing::info;
use tracing::info_span;
use tracing::Instrument;
use webtransport::WebTransportServer;
use wtransport::tls::Sha256Digest;
use wtransport::Identity;
use wtransport::RecvStream;
use std::thread;

#[tokio::main]
async fn main() -> Result<()> {
    utils::init_logging();


    let identity = Identity::self_signed(["localhost", "127.0.0.1", "::1"]).unwrap();
    let cert_digest = identity.certificate_chain().as_slice()[0].hash();
    println!("{}", cert_digest);

    let webtransport_server = WebTransportServer::new(identity)?;



    let http_server = HttpServer::new(&cert_digest, webtransport_server.local_port()).await?;

    info!(
        "Open Google Chrome and go to: http://127.0.0.1:{}",
        http_server.local_port()
    );

    tokio::select! {
        result = http_server.serve() => {
            error!("HTTP server: {:?}", result);
        }
        result = webtransport_server.serve() => {
            error!("WebTransport server: {:?}", result);
        }
    }

    Ok(())
}

mod webtransport {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;
    use tokio::sync::{broadcast, RwLock};
    use wtransport::SendStream;
    use std::time::Duration;
    use wtransport::endpoint::endpoint_side::Server;
    use wtransport::endpoint::IncomingSession;
    use wtransport::Connection;
    use wtransport::Endpoint;
    use wtransport::ServerConfig;


    pub struct WebTransportServer {
        endpoint: Endpoint<Server>,
    }

    impl WebTransportServer {
        pub fn new(identity: Identity) -> Result<Self> {
            let config = ServerConfig::builder()
                .with_bind_default(0)
                .with_identity(identity)
                .keep_alive_interval(Some(Duration::from_secs(3)))
                .build();

            let endpoint = Endpoint::server(config)?;

            Ok(Self {
                endpoint
            })
        }

        pub fn local_port(&self) -> u16 {
            self.endpoint.local_addr().unwrap().port()
        }

        pub async fn serve(self) -> Result<()> {
            let rooms: Arc<RwLock<HashMap<String, broadcast::Sender<Vec<u8>>>>> =
                Arc::new(RwLock::new(HashMap::new()));

            info!("Server running on port {}", self.local_port());

            for id in 0.. {
                info!("Iterating Range {}", id);
                let incoming_session = self.endpoint.accept().await;

                let rooms = rooms.clone();
                tokio::spawn(
                    Self::handle_incoming_session(incoming_session, id, rooms)
                        .instrument(info_span!("Connection", id)),
                );
            }

            Ok(())
        }

        async fn handle_incoming_session(
            incoming_session: IncomingSession,
            id: u32,
            rooms: Arc<RwLock<HashMap<String, broadcast::Sender<Vec<u8>>>>>,
        ) {

            async fn handle_bi_stream(
                mut send_stream: webtransport::SendStream,
                mut recv_stream: webtransport::RecvStream,
                rooms: Arc<RwLock<HashMap<String, broadcast::Sender<Vec<u8>>>>>,
            ) {
                let mut len_buf = [0u8; 4];
                if recv_stream.read_exact(&mut len_buf).await.is_err() {
                    info!("Failed to read room id length");
                    return;
                }

                let room_len = u32::from_be_bytes(len_buf) as usize;
                let mut room_bytes = vec![0u8; room_len];
                if recv_stream.read_exact(&mut room_bytes[..]).await.is_err() {
                    info!("Failed to read room id bytes");
                    return;
                }

                let room_id = String::from_utf8(room_bytes).unwrap_or_else(|_| "default".into());
                info!("Client joined room: {}", room_id);

                let tx = {
                    let mut map = rooms.write().await;
                    map.entry(room_id.clone())
                        .or_insert_with(|| {
                            let (tx, _rx) = broadcast::channel::<Vec<u8>>(100);
                            tx
                        })
                        .clone()
                };

                let mut rx = tx.subscribe();

                let roomidClone = room_id.clone();

                let read_task = tokio::spawn({
                    let tx = tx.clone();
                    async move {
                        loop {
                            let mut len_buf = [0u8; 4];
                            if recv_stream.read_exact(&mut len_buf).await.is_err() {
                                info!("Receive stream closed for room {}", room_id);
                                break;
                            }

                            let msg_len = u32::from_be_bytes(len_buf) as usize;
                            let mut msg = vec![0u8; msg_len];
                            if recv_stream.read_exact(&mut msg).await.is_err() {
                                info!("Error reading message body for room {}", room_id);
                                break;
                            }

                            if tx.send([&(msg.len() as u32).to_be_bytes(), &msg[..]].concat()).is_err() {
                                info!("No active receivers in room {}", room_id);
                            }
                        }
                    }
                });

                let write_task = tokio::spawn(async move {
                    while let Ok(msg) = rx.recv().await {
                        if send_stream.write_all(&msg[..]).await.is_err() {
                            info!("Error sending message to client in room {}", roomidClone);
                            break;
                        }
                    }
                });

                let _ = tokio::join!(read_task, write_task);
            }


            async fn handle_incoming_session_impl(
                incoming_session: IncomingSession,
                id: u32,
                rooms: Arc<RwLock<HashMap<String, broadcast::Sender<Vec<u8>>>>>,
            ) -> Result<()> {

                info!("Waiting for session request...");

                let session_request = incoming_session.await?;

                info!(
                    "New session: Authority: '{}', Path: '{}'",
                    session_request.authority(),
                    session_request.path()
                );


                let connection = session_request.accept().await?;

                info!("Waiting for data from client...");


                loop {
                    tokio::select! {
                        stream = connection.accept_bi() => {
                          let (mut send_stream,mut recv_stream) = stream?;
                            let room_clone = rooms.clone();

                            tokio::spawn(async move {
                              handle_bi_stream(send_stream, recv_stream, room_clone).await;
                            });


                          info!("Accepted BI stream");
                      }
                    }
                }
            
            }

            let result = handle_incoming_session_impl(incoming_session, id, rooms.clone()).await;

            info!("Result: {:?}", result);
        }
    }
}

mod http {
    use super::*;
    use axum::http::header::CONTENT_TYPE;
    use axum::response::Html;
    use axum::routing::get;
    use axum::serve;
    use axum::serve::Serve;
    use axum::Router;
    use axum::Json;
    use std::net::Ipv4Addr;
    use std::net::SocketAddr;
    use std::path::Path;
    use tokio::net::TcpListener;
    use wtransport::tls::Sha256DigestFmt;
    use serde::Serialize;
    use tower_http::services::ServeDir;

    #[derive(Serialize)]
    struct ServerDetails {
        cert_digest: String,
        webtransport_port: u16,
    }

    pub struct HttpServer {
        serve: Serve<Router, Router>,
        local_port: u16,
    }

    impl HttpServer {
        const PORT: u16 = 5001;

        pub async fn new(cert_digest: &Sha256Digest, webtransport_port: u16) -> Result<Self> {
            let router = Self::build_router(cert_digest, webtransport_port);

            let listener =
                TcpListener::bind(SocketAddr::new(Ipv4Addr::LOCALHOST.into(), Self::PORT))
                    .await
                    .context("Cannot bind TCP listener for HTTP server")?;

            let local_port = listener
                .local_addr()
                .context("Cannot get local port")?
                .port();

            Ok(HttpServer {
                serve: serve(listener, router),
                local_port,
            })
        }

        pub fn local_port(&self) -> u16 {
            self.local_port
        }

        pub async fn serve(self) -> Result<()> {
            info!("Server running on port {}", self.local_port());

            self.serve.await.context("HTTP server error")?;

            Ok(())
        }

        fn build_router(cert_digest: &Sha256Digest, webtransport_port: u16) -> Router {
            let cert_digest = cert_digest.fmt(Sha256DigestFmt::BytesArray);

            println!("{}", &cert_digest);

            let details_route = Router::new().route(
                "/details",
                get(move || {
                    let data = ServerDetails {
                        cert_digest,
                        webtransport_port,
                    };
                    async move { Json(data) }
                }),
            );

            let static_files = ServeDir::new("public")
                .append_index_html_on_directories(true);

            Router::new()
                .merge(details_route)
                .nest_service("/", static_files)

        }
    }
}

mod utils {
    use tracing_subscriber::filter::LevelFilter;
    use tracing_subscriber::EnvFilter;

    pub fn init_logging() {
        let env_filter = EnvFilter::builder()
            .with_default_directive(LevelFilter::INFO.into())
            .from_env_lossy();

        tracing_subscriber::fmt()
            .with_target(true)
            .with_level(true)
            .with_env_filter(env_filter)
            .init();
    }
}

