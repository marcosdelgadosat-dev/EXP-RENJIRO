const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

let faseAtual = 'LOBBY';
let jogadores = {}; 
let baralho = [];
let tambor = [0,0,0,0,0,0];
let posicaoTambor = 0;
let ordemTurnos = [];
let turnoIndex = 0;

function avancarTurno() {
    if (ordemTurnos.length === 0) return;
    let loopCount = 0;
    do {
        turnoIndex++;
        if (turnoIndex >= ordemTurnos.length) turnoIndex = 0;
        let idAtual = ordemTurnos[turnoIndex];
        let j = jogadores[idAtual];
        
        if (j && j.online) {
            if (faseAtual === 'BLACKJACK' && j.status === 'JOGANDO') return;
            if (faseAtual === 'ROLETA' && j.status === 'VIVO') return;
        }
        loopCount++;
    } while (loopCount <= ordemTurnos.length);
}

function removerJogadorDaOrdem(id) {
    let idx = ordemTurnos.indexOf(id);
    if (idx !== -1) {
        ordemTurnos.splice(idx, 1);
        if (turnoIndex > idx) turnoIndex--;
        else if (turnoIndex >= ordemTurnos.length) turnoIndex = 0;
    }
    delete jogadores[id];
    
    if (ordemTurnos.length > 0) {
        let j = jogadores[ordemTurnos[turnoIndex]];
        if (faseAtual === 'BLACKJACK' && (j.status !== 'JOGANDO' || !j.online)) avancarTurno();
        if (faseAtual === 'ROLETA' && (j.status !== 'VIVO' || !j.online)) avancarTurno();
    }
}

function criarBaralho() {
    const naipes = ['♠', '♥', '♦', '♣'];
    const valores = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    let novoBaralho = [];
    for (let naipe of naipes) {
        for (let valor of valores) {
            let peso = parseInt(valor);
            if (['J', 'Q', 'K'].includes(valor)) peso = 10;
            if (valor === 'A') peso = 11;
            novoBaralho.push({ texto: `${valor}${naipe}`, peso: peso, cor: (naipe==='♥'||naipe==='♦') ? 'red' : 'black' });
        }
    }
    return novoBaralho.sort(() => Math.random() - 0.5);
}

function calcularMao(cartas) {
    let soma = 0; let ases = 0;
    for (let c of cartas) { soma += c.peso; if (c.peso === 11) ases += 1; }
    while (soma > 21 && ases > 0) { soma -= 10; ases -= 1; }
    return soma;
}

// NÉVOA DE GUERRA
function emitirEstado() {
    for (let socketId in jogadores) {
        if (!jogadores[socketId].online) continue;

        let estadoPersonalizado = {
            fase: faseAtual, 
            posicaoTambor: posicaoTambor,
            turnoAtualId: ordemTurnos[turnoIndex] || null,
            jogadores: {}
        };

        for (let id in jogadores) {
            let j = jogadores[id];
            let jClone = JSON.parse(JSON.stringify(j)); 

            let ocultar = (id !== socketId) && (j.status === 'JOGANDO' || j.status === 'PAROU');

            if (ocultar) {
                jClone.cartas = j.cartas.map((c, index) => {
                    if (index === 0) return c; 
                    return { texto: '?', cor: 'oculta', peso: 0 }; 
                });
                jClone.pontos = '?'; 
            }

            estadoPersonalizado.jogadores[id] = jClone;
        }

        io.to(socketId).emit('atualizarEstado', estadoPersonalizado);
    }
}

function verificarFimBlackjack() {
    let todosFinalizados = true;
    for (let id of ordemTurnos) {
        let j = jogadores[id];
        if (j.online && j.status === 'JOGANDO') {
            todosFinalizados = false;
            break;
        }
    }
    if (todosFinalizados) {
        apurarVencedorBJInterno();
    }
}

// APURAÇÃO DE VENCEDORES E DESEMPATES
function apurarVencedorBJInterno() {
    let maiorPonto = 0;
    let jogadoresValidos = Object.values(jogadores).filter(j => j.status === 'PAROU' || j.status === 'JOGANDO' || j.status === 'VENCEDOR');
    
    jogadoresValidos.forEach(j => {
        if (j.pontos <= 21 && j.pontos > maiorPonto) maiorPonto = j.pontos;
    });
    
    let empatados = jogadoresValidos.filter(j => j.pontos === maiorPonto);

    if (empatados.length === 1) {
        let vencedor = empatados[0];
        vencedor.status = 'VENCEDOR';
        vencedor.vitorias = (vencedor.vitorias || 0) + 1;
        
        Object.values(jogadores).forEach(j => {
            if (j.id !== vencedor.id && j.status !== 'ESTOUROU') j.status = 'PERDEU';
        });
        
        emitirEstado();
        io.emit('tocarSom', vencedor.vitorias >= 2 ? 'jackpot' : 'vitoria');
        io.emit('avisoGeral', `🏆 ${vencedor.nome} VENCEU O BLACKJACK COM ${maiorPonto} PONTOS!`);

    } else if (empatados.length > 1) {
        Object.values(jogadores).forEach(j => {
            if (!empatados.includes(j) && j.status !== 'ESTOUROU') j.status = 'PERDEU';
        });

        baralho = criarBaralho();
        ordemTurnos = empatados.map(j => j.id);
        turnoIndex = 0;

        empatados.forEach(j => {
            j.cartas = [baralho.pop(), baralho.pop()];
            j.pontos = calcularMao(j.cartas);
            // Proteção da Banca na Morte Súbita também
            if (j.pontos === 21 && !j.isPremium) {
                j.status = 'PAROU';
            } else {
                j.status = 'JOGANDO'; 
            }
        });

        emitirEstado();
        io.emit('tocarSom', 'carta');
        io.emit('avisoGeral', `⚔️ EMPATE EM ${maiorPonto} PONTOS! Rodada de Desempate iniciada!`);
        verificarFimBlackjack(); 

    } else {
        Object.values(jogadores).forEach(j => {
            if (j.status !== 'ESTOUROU') j.status = 'PERDEU';
        });
        emitirEstado();
        io.emit('avisoGeral', '💀 TODOS ESTOURARAM! A Banca recolhe as apostas.');
    }
}

io.on('connection', (socket) => {

    socket.on('entrar', (dados) => {
        if (dados.reconnectId && jogadores[dados.reconnectId]) {
            jogadores[socket.id] = jogadores[dados.reconnectId];
            jogadores[socket.id].id = socket.id;
            jogadores[socket.id].online = true;
            delete jogadores[dados.reconnectId];
            let idx = ordemTurnos.indexOf(dados.reconnectId);
            if (idx !== -1) ordemTurnos[idx] = socket.id;
            emitirEstado();
            return;
        }

        jogadores[socket.id] = {
            id: socket.id, nome: dados.nome,
            isPremium: dados.chave === "dealer",
            cartas: [], pontos: 0, vitorias: 0,
            status: 'AGUARDANDO', trunfoUsado: false, online: true
        };
        emitirEstado();
    });

    socket.on('resetarCassino', () => {
        if (jogadores[socket.id]?.isPremium) {
            faseAtual = 'LOBBY'; jogadores = {}; baralho = []; ordemTurnos = []; tambor = [0,0,0,0,0,0];
            io.emit('reiniciarNavegador');
        }
    });

    socket.on('iniciarBlackjack', () => {
        if (!jogadores[socket.id]?.isPremium) return;
        faseAtual = 'BLACKJACK';
        baralho = criarBaralho();
        ordemTurnos = Object.keys(jogadores).filter(id => jogadores[id].online);
        turnoIndex = 0;
        
        for (let id in jogadores) {
            let j = jogadores[id];
            j.cartas = [baralho.pop(), baralho.pop()];
            j.pontos = calcularMao(j.cartas);
            
            // A Banca nunca sofre auto-stop na distribuição inicial
            if (j.pontos === 21 && !j.isPremium) {
                j.status = 'PAROU';
            } else {
                j.status = 'JOGANDO';
            }
            j.trunfoUsado = false;
        }
        
        setTimeout(() => io.emit('tocarSom', 'carta'), 500);
        emitirEstado();
        verificarFimBlackjack();
    });

    socket.on('iniciarRoleta', () => {
        if (!jogadores[socket.id]?.isPremium) return;
        faseAtual = 'ROLETA';
        tambor = [0,0,0,0,0,0]; tambor[Math.floor(Math.random() * 6)] = 1; posicaoTambor = 0;
        ordemTurnos = Object.keys(jogadores).filter(id => jogadores[id].online);
        turnoIndex = 0;

        for (let id in jogadores) {
            jogadores[id].status = 'VIVO'; 
            jogadores[id].trunfoUsado = false;
            jogadores[id].cartas = []; 
        }
        emitirEstado();
    });

    socket.on('comprarCarta', () => {
        if (socket.id !== ordemTurnos[turnoIndex]) return;
        let p = jogadores[socket.id];
        
        if (p && p.status === 'JOGANDO') {
            p.cartas.push(baralho.pop());
            p.pontos = calcularMao(p.cartas);
            
            if (p.pontos > 21) { 
                if (!p.isPremium) {
                    p.status = 'ESTOUROU'; 
                    avancarTurno(); 
                    io.emit('avisoGeral', `💥 ${p.nome} ESTOUROU com ${p.pontos}!`); 
                }
                // Se for a Banca (Premium), ela não estoura automaticamente e nem passa o turno. Fica em silêncio.
            } 
            else if (p.pontos === 21) { 
                if (!p.isPremium) {
                    p.status = 'PAROU'; 
                    avancarTurno(); 
                }
            }
            emitirEstado();
            io.emit('tocarSom', 'carta');
            verificarFimBlackjack();
        }
    });

    socket.on('parar', () => {
        if (socket.id !== ordemTurnos[turnoIndex]) return;
        let p = jogadores[socket.id];
        
        // Se a Banca apertar parar e estiver acima de 21, aí sim ela estoura
        if (p.pontos > 21) {
            p.status = 'ESTOUROU';
            if (p.isPremium) io.emit('avisoGeral', `💥 A Banca finalizou o turno e ESTOUROU!`);
        } else {
            p.status = 'PAROU';
        }
        
        avancarTurno();
        emitirEstado();
        io.emit('tocarSom', 'fichas');
        verificarFimBlackjack();
    });

    // A TRAPAÇA DA BANCA
    socket.on('roubarBlackjackDirigido', (dados) => {
        let eu = jogadores[socket.id]; let alvo = jogadores[dados.alvoId];
        if (eu.isPremium && alvo) {
            let minha = eu.cartas[dados.minhaIndex]; let dele = alvo.cartas[dados.alvoIndex];
            
            eu.cartas[dados.minhaIndex] = dele; 
            alvo.cartas[dados.alvoIndex] = minha;
            
            eu.pontos = calcularMao(eu.cartas); 
            alvo.pontos = calcularMao(alvo.cartas);
            
            // A Banca sempre continua JOGANDO após a trapaça até apertar Parar
            eu.status = 'JOGANDO';
            
            // Atualiza a vítima
            if (alvo.pontos > 21) { 
                alvo.status = 'ESTOUROU'; 
                io.emit('avisoGeral', `💥 ${alvo.nome} ESTOUROU misteriosamente...`); 
            } else if (alvo.pontos === 21) {
                alvo.status = 'PAROU';
            } else {
                // Se o alvo estava estourado e a banca curou ele, ele volta pro jogo
                if (alvo.status === 'ESTOUROU') alvo.status = 'JOGANDO'; 
            }
            
            emitirEstado();
            io.emit('tocarSom', 'carta');
            verificarFimBlackjack();
        }
    });

    socket.on('pedirSorte', () => {
        if (jogadores[socket.id]?.isPremium) socket.emit('avisoPrivado', tambor[posicaoTambor] === 1 ? '⚠️ A MORTE ESTÁ NA CÂMARA!' : '✅ Câmara vazia...');
    });

    socket.on('atirar', (alvoId) => {
        if (socket.id !== ordemTurnos[turnoIndex]) return;
        let atirador = jogadores[socket.id];
        
        if (alvoId !== socket.id) {
            if (atirador.trunfoUsado) return; 
            atirador.trunfoUsado = true; 
        }

        let temBala = tambor[posicaoTambor] === 1;
        io.emit('resultadoTiro', { atirador: atirador.nome, alvo: jogadores[alvoId].nome, morreu: temBala });
        io.emit('tocarSom', temBala ? 'tiro' : 'click');

        if (temBala) {
            jogadores[alvoId].status = 'MORTO';
            let vivos = Object.values(jogadores).filter(j => j.status === 'VIVO' && j.online);
            if (vivos.length === 1) {
                let sobrevivente = vivos[0];
                sobrevivente.status = 'VENCEDOR';
                sobrevivente.vitorias = (sobrevivente.vitorias || 0) + 1;
                io.emit('tocarSom', sobrevivente.vitorias >= 2 ? 'jackpot' : 'vitoria');
                io.emit('avisoGeral', `🏆 ${sobrevivente.nome} SOBREVIVEU À ROLETA RUSSA!`);
            } else {
                tambor = [0,0,0,0,0,0]; tambor[Math.floor(Math.random() * 6)] = 1; posicaoTambor = 0;
                if (alvoId === socket.id) avancarTurno();
            }
        } else {
            posicaoTambor++;
            if(posicaoTambor > 5) { tambor = [0,0,0,0,0,0]; tambor[Math.floor(Math.random() * 6)] = 1; posicaoTambor = 0; }
            avancarTurno();
        }
        emitirEstado();
    });

    socket.on('disconnect', () => {
        if (jogadores[socket.id]) {
            jogadores[socket.id].online = false;
            let dealers = Object.values(jogadores).filter(j => j.isPremium && j.online);
            dealers.forEach(d => io.to(d.id).emit('jogadorCaiu', { id: socket.id, nome: jogadores[socket.id].nome }));
            emitirEstado();
            verificarFimBlackjack();
        }
    });

    socket.on('expulsarJogador', (idQueda) => {
        if (jogadores[socket.id]?.isPremium) { removerJogadorDaOrdem(idQueda); emitirEstado(); verificarFimBlackjack(); }
    });
});

server.listen(3000, () => console.log('Domínio aberto na porta 3000'));