import * as flatbuffers from "https://cdn.jsdelivr.net/npm/flatbuffers@25.9.23/+esm";
export class Message {
    constructor() {
        this.bb = null;
        this.bb_pos = 0;
    }
    __init(i, bb) {
        this.bb_pos = i;
        this.bb = bb;
        return this;
    }
    static getRootAsMessage(bb, obj) {
        return (obj || new Message()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
    }
    static getSizePrefixedRootAsMessage(bb, obj) {
        bb.setPosition(bb.position() + flatbuffers.SIZE_PREFIX_LENGTH);
        return (obj || new Message()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
    }
    username(optionalEncoding) {
        const offset = this.bb.__offset(this.bb_pos, 4);
        return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
    }
    text(optionalEncoding) {
        const offset = this.bb.__offset(this.bb_pos, 6);
        return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
    }
    static startMessage(builder) {
        builder.startObject(2);
    }
    static addUsername(builder, usernameOffset) {
        builder.addFieldOffset(0, usernameOffset, 0);
    }
    static addText(builder, textOffset) {
        builder.addFieldOffset(1, textOffset, 0);
    }
    static endMessage(builder) {
        const offset = builder.endObject();
        return offset;
    }
    static finishMessageBuffer(builder, offset) {
        builder.finish(offset);
    }
    static finishSizePrefixedMessageBuffer(builder, offset) {
        builder.finish(offset, undefined, true);
    }
    static createMessage(builder, usernameOffset, textOffset) {
        Message.startMessage(builder);
        Message.addUsername(builder, usernameOffset);
        Message.addText(builder, textOffset);
        return Message.endMessage(builder);
    }
}
