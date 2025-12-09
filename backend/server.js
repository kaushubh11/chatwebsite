const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const cors = require('cors');

app.use(cors());

const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    },
    maxHttpBufferSize: 50 * 1024 * 1024 // 50MB
});

// Data Store (In-memory for now)
let rooms = {
    'general': {
        id: 'general',
        name: 'General Lounge',
        icon: '💬', // Default emoji icon
        messages: []
    },
    'memes': {
        id: 'memes',
        name: 'Meme Dump',
        icon: '🐸',
        messages: []
    }
};

app.get('/', (req, res) => {
    res.send('Meme Chat Backend is Running!');
});

io.on('connection', (socket) => {
    console.log('User connected: ' + socket.id);

    // Send list of rooms on connect
    socket.emit('room-list', Object.values(rooms));

    socket.on('join-room', ({ roomId, username }) => {
        socket.join(roomId);
        socket.username = username;
        socket.currentRoom = roomId;

        // Send history
        if (rooms[roomId]) {
            socket.emit('chat-history', rooms[roomId].messages);
        }
    });

    socket.on('create-room', ({ name, icon }) => {
        const id = name.toLowerCase().replace(/\s+/g, '-');
        if (!rooms[id]) {
            rooms[id] = {
                id,
                name,
                icon: icon || '💭',
                messages: []
            };
            // Broadcast new room to everyone
            io.emit('room-list', Object.values(rooms));
        }
    });

    socket.on('chat-message', ({ text, image, roomId, file, fileName, fileType, audio }) => {
        if (!rooms[roomId]) return;

        const msg = {
            id: Date.now().toString(),
            user: socket.username || 'Anon',
            text,
            image,
            file,
            fileName,
            fileType,
            audio,
            timestamp: new Date().toISOString()
        };

        rooms[roomId].messages.push(msg);
        if (rooms[roomId].messages.length > 50) rooms[roomId].messages.shift();
        io.to(roomId).emit('new-message', msg);
    });

    socket.on('update-room-icon', ({ roomId, icon }) => {
        if (rooms[roomId]) {
            rooms[roomId].icon = icon;
            io.emit('room-list', Object.values(rooms)); // Refresh lists
        }
    });

    socket.on('typing', ({ roomId }) => {
        socket.to(roomId).emit('others-typing', { user: socket.username });
    });

    // --- WebRTC Signaling ---
    socket.on('join-voice', ({ roomId }) => {
        socket.to(roomId).emit('user-joined-voice', socket.id);

        io.to(roomId).emit('new-message', {
            id: Date.now().toString(),
            user: 'SYSTEM',
            text: `${socket.username} joined voice 📞`,
            type: 'system',
            subtype: 'voice-join',
            timestamp: new Date().toISOString()
        });
    });

    socket.on('leave-voice', ({ roomId }) => {
        socket.to(roomId).emit('user-left-voice', socket.id);

        io.to(roomId).emit('new-message', {
            id: Date.now().toString(),
            user: 'SYSTEM',
            text: `${socket.username} left voice 🔇`,
            type: 'system',
            subtype: 'voice-leave',
            timestamp: new Date().toISOString()
        });
    });

    socket.on('offer', (payload) => {
        io.to(payload.target).emit('offer', payload);
    });

    socket.on('answer', (payload) => {
        io.to(payload.target).emit('answer', payload);
    });


    socket.on('ice-candidate', (incoming) => {
        io.to(incoming.target).emit('ice-candidate', incoming);
    });

    // --- Games Logic ---
    // --- Games Logic ---
    socket.on('start-game', ({ roomId, type }) => {
        if (!rooms[roomId]) return;

        let gameState = {};
        let systemMsg = "";

        if (type === 'tictactoe') {
            gameState = {
                type: 'tictactoe',
                board: Array(9).fill(null),
                turn: 'X',
                players: { X: socket.id, O: null },
                winner: null,
                isDraw: false
            };
            systemMsg = `${socket.username} started a game of Tic-Tac-Toe!`;
        } else if (type === 'rps') {
            gameState = {
                type: 'rps',
                players: { p1: socket.id, p2: null }, // p1, p2
                moves: { p1: null, p2: null },
                winner: null, // 'p1', 'p2', 'draw'
                status: 'waiting_for_p2' // waiting_for_p2, playing, finished
            };
            systemMsg = `${socket.username} started Rock Paper Scissors!`;
        }

        rooms[roomId].game = gameState;

        io.to(roomId).emit('game-state', rooms[roomId].game);

        io.to(roomId).emit('new-message', {
            id: Date.now().toString(),
            user: 'SYSTEM',
            text: systemMsg,
            type: 'system',
            timestamp: new Date().toISOString()
        });
    });

    socket.on('quit-game', ({ roomId }) => {
        if (rooms[roomId] && rooms[roomId].game) {
            delete rooms[roomId].game;
            io.to(roomId).emit('game-state', null);
            io.to(roomId).emit('new-message', {
                id: Date.now().toString(),
                user: 'SYSTEM',
                text: `Game ended by ${socket.username}`,
                type: 'system',
                timestamp: new Date().toISOString()
            });
        }
    });

    socket.on('game-move', ({ roomId, index, move }) => {
        const room = rooms[roomId];
        if (!room || !room.game) return;
        const game = room.game;

        // --- Tic-Tac-Toe Logic ---
        if (game.type === 'tictactoe') {
            if (game.winner || game.isDraw) return;

            // Auto-assign O
            if (game.players.O === null && socket.id !== game.players.X) {
                game.players.O = socket.id;
            }

            // Validate Turn
            if (game.players[game.turn] !== socket.id) return;

            // Validate Move
            if (game.board[index] !== null) return;

            // Execute Move
            game.board[index] = game.turn;

            // Check Win
            const winPatterns = [
                [0, 1, 2], [3, 4, 5], [6, 7, 8],
                [0, 3, 6], [1, 4, 7], [2, 5, 8],
                [0, 4, 8], [2, 4, 6]
            ];

            for (const pattern of winPatterns) {
                const [a, b, c] = pattern;
                if (game.board[a] && game.board[a] === game.board[b] && game.board[a] === game.board[c]) {
                    game.winner = game.turn;
                    break;
                }
            }

            // Check Draw
            if (!game.winner && !game.board.includes(null)) {
                game.isDraw = true;
            }

            // Toggle Turn
            game.turn = game.turn === 'X' ? 'O' : 'X';

            io.to(roomId).emit('game-state', game);

            if (game.winner) {
                io.to(roomId).emit('new-message', {
                    id: Date.now().toString(),
                    user: 'SYSTEM',
                    text: `Game Over! ${game.winner} wins!`,
                    type: 'system',
                    timestamp: new Date().toISOString()
                });
            }
        }

        // --- Rock Paper Scissors Logic ---
        else if (game.type === 'rps') {
            // Join as P2 if needed
            if (!game.players.p2 && socket.id !== game.players.p1) {
                game.players.p2 = socket.id;
                game.status = 'playing';
            }

            // Must be a player
            if (socket.id !== game.players.p1 && socket.id !== game.players.p2) return;

            // Register Move
            if (socket.id === game.players.p1) game.moves.p1 = move;
            if (socket.id === game.players.p2) game.moves.p2 = move;

            // Check if both moved
            if (game.moves.p1 && game.moves.p2) {
                game.status = 'finished';

                const m1 = game.moves.p1;
                const m2 = game.moves.p2;

                if (m1 === m2) {
                    game.winner = 'draw';
                } else if (
                    (m1 === 'rock' && m2 === 'scissors') ||
                    (m1 === 'paper' && m2 === 'rock') ||
                    (m1 === 'scissors' && m2 === 'paper')
                ) {
                    game.winner = 'p1';
                } else {
                    game.winner = 'p2';
                }
            }

            io.to(roomId).emit('game-state', game);
            if (game.status === 'finished') {
                const winnerName = game.winner === 'draw' ? 'No one' : (game.winner === 'p1' ? 'Host' : 'Challenger');
                io.to(roomId).emit('new-message', {
                    id: Date.now().toString(),
                    user: 'SYSTEM',
                    text: `RPS: ${winnerName} won! (${game.moves.p1} vs ${game.moves.p2})`,
                    type: 'system',
                    timestamp: new Date().toISOString()
                });
            }
        }
    });
});

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`listening on *:${PORT}`);
});
