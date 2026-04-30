const { createServer } = require("http");
const { Server }       = require("socket.io");

const httpServer = createServer();
const io = new Server(httpServer, { cors: { origin: "*" } });

// الغرف
// { code: { players: [id1,id2], words: {id:word}, scores: {id:n}, attempts: {id:n}, finished: {id:bool} } }
const rooms = {};

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms[code] ? generateCode() : code;
}

function calcPoints(attempts) {
  // attempts = عدد المحاولات (1-6)، خسر = 0
  if (!attempts || attempts < 1) return 0;
  return Math.max(0, 7 - attempts);
}

io.on("connection", (socket) => {
  console.log("✅ اتصل:", socket.id);

  // ── إنشاء غرفة ──
  socket.on("room:create", () => {
    const code = generateCode();
    rooms[code] = {
      players:  [socket.id],
      words:    {},
      scores:   { [socket.id]: 0 },
      attempts: {},
      finished: {},
    };
    socket.join(code);
    socket.roomCode = code;
    socket.emit("room:created", { code });
    console.log(`🏠 غرفة: ${code}`);
  });

  // ── انضمام ──
  socket.on("room:join", ({ code }) => {
    const room = rooms[code];
    if (!room)                    return socket.emit("room:error", { message: "الكود غلط، تأكد وحاول مرة ثانية" });
    if (room.players.length >= 2) return socket.emit("room:error", { message: "الغرفة ممتلئة!" });

    room.players.push(socket.id);
    room.scores[socket.id] = 0;
    socket.join(code);
    socket.roomCode = code;

    socket.emit("room:joined");
    socket.to(code).emit("room:playerJoined");
    console.log(`👥 انضم: ${code}`);
  });

  // ── كل لاعب يرسل كلمته السرية ──
  socket.on("game:setWord", ({ word }) => {
    const code = socket.roomCode;
    const room = rooms[code];
    if (!room) return;

    room.words[socket.id] = word.trim();

    if (Object.keys(room.words).length === 2) {
      const [p1, p2] = room.players;
      // كل لاعب يحصل كلمة الثاني + نقاطه الحالية
      io.to(p1).emit("game:start", {
        secretWord: room.words[p2],
        myScore:    room.scores[p1],
        opScore:    room.scores[p2],
      });
      io.to(p2).emit("game:start", {
        secretWord: room.words[p1],
        myScore:    room.scores[p2],
        opScore:    room.scores[p1],
      });
      // نصفّر attempts و finished للجولة الجديدة
      room.attempts = {};
      room.finished = {};
      console.log(`🎮 بدأت جولة في ${code}`);
    }
  });

  // ── لاعب أنهى جولته (فاز أو خسر) ──
  socket.on("game:finished", ({ attempts }) => {
    const code = socket.roomCode;
    const room = rooms[code];
    if (!room) return;

    room.attempts[socket.id] = attempts; // 1-6 أو 0 إذا خسر
    room.finished[socket.id] = true;

    // أخبر الثاني إن صاحبه خلص
    socket.to(code).emit("game:opponentFinished");

    // لما الاثنين ينهوا
    if (Object.keys(room.finished).length === 2) {
      const [p1, p2] = room.players;
      const att1 = room.attempts[p1] || 0;
      const att2 = room.attempts[p2] || 0;
      const pts1 = calcPoints(att1);
      const pts2 = calcPoints(att2);

      // أضف النقاط
      room.scores[p1] += pts1;
      room.scores[p2] += pts2;

      // حدد الفائز
      let winner = null;
      if (pts1 > pts2)       winner = p1;
      else if (pts2 > pts1)  winner = p2;
      // تعادل: winner = null

      // أرسل النتيجة للاثنين
      io.to(p1).emit("round:result", {
        winner,        // socket id الفائز أو null
        myAttempts:  att1,
        opAttempts:  att2,
        myPoints:    pts1,
        opPoints:    pts2,
        myScore:     room.scores[p1],
        opScore:     room.scores[p2],
        iWon:        winner === p1,
        isDraw:      winner === null,
      });
      io.to(p2).emit("round:result", {
        winner,
        myAttempts:  att2,
        opAttempts:  att1,
        myPoints:    pts2,
        opPoints:    pts1,
        myScore:     room.scores[p2],
        opScore:     room.scores[p1],
        iWon:        winner === p2,
        isDraw:      winner === null,
      });

      // نظّف الكلمات للجولة القادمة
      room.words = {};
      console.log(`🏆 نتيجة ${code}: p1=${pts1}pts p2=${pts2}pts`);
    }
  });

  // ── لاعب يطلب جولة جديدة ──
  socket.on("game:rematch", () => {
    const code = socket.roomCode;
    const room = rooms[code];
    if (!room) return;

    if (!room.rematch) room.rematch = new Set();
    room.rematch.add(socket.id);

    // لما الاثنين يوافقون
    if (room.rematch.size === 2) {
      room.rematch = new Set();
      io.to(code).emit("game:rematchReady");
      console.log(`🔄 جولة جديدة في ${code}`);
    } else {
      // انتظر الثاني
      socket.to(code).emit("game:rematchRequested");
    }
  });

  // ── قطع الاتصال ──
  socket.on("disconnect", () => {
    const code = socket.roomCode;
    if (code && rooms[code]) {
      socket.to(code).emit("room:error", { message: "صاحبك قطع الاتصال 😢" });
      delete rooms[code];
    }
    console.log("🔴 قطع:", socket.id);
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => console.log(`🚀 السيرفر شغال على port ${PORT}`));