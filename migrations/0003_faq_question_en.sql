-- Optional English version of each FAQ question. It is shown in the "how it works" panel when the UI is in English.
-- The answers stay in Spanish: the model translates them when the visitor writes in English.
ALTER TABLE faqs ADD COLUMN question_en TEXT;

-- Translations for the sample entries. Matching on the Spanish question leaves entries edited in /admin untouched.
UPDATE faqs SET question_en = 'What are your opening hours?' WHERE question = '¿Cuál es el horario?';
UPDATE faqs SET question_en = 'Where are you and how do I get there?' WHERE question = '¿Dónde estáis y cómo llegar?';
UPDATE faqs SET question_en = 'What''s on the menu and how much does it cost?' WHERE question = '¿Qué hay en la carta y cuánto cuesta?';
UPDATE faqs SET question_en = 'Do you have vegan options?' WHERE question = '¿Tenéis opciones veganas?';
UPDATE faqs SET question_en = 'Do you have gluten-free options?' WHERE question = '¿Tenéis opciones sin gluten?';
UPDATE faqs SET question_en = 'Which allergens do your products contain?' WHERE question = '¿Qué alérgenos tienen vuestros productos?';
UPDATE faqs SET question_en = 'Can I book a table?' WHERE question = '¿Puedo reservar mesa?';
UPDATE faqs SET question_en = 'Do you do takeaway orders?' WHERE question = '¿Hacéis pedidos para llevar?';
UPDATE faqs SET question_en = 'Is there wifi?' WHERE question = '¿Hay wifi?';
UPDATE faqs SET question_en = 'Are pets allowed?' WHERE question = '¿Se admiten mascotas?';
UPDATE faqs SET question_en = 'Is it wheelchair accessible?' WHERE question = '¿Es accesible para sillas de ruedas?';
UPDATE faqs SET question_en = 'Which payment methods do you accept?' WHERE question = '¿Qué métodos de pago aceptáis?';
UPDATE faqs SET question_en = 'Can I host a private event?' WHERE question = '¿Se pueden hacer eventos privados?';
UPDATE faqs SET question_en = 'Do you have gift cards?' WHERE question = '¿Tenéis tarjeta regalo?';
UPDATE faqs SET question_en = 'Is there parking nearby?' WHERE question = '¿Hay aparcamiento cerca?';
UPDATE faqs SET question_en = 'Can I work on my laptop?' WHERE question = '¿Puedo trabajar con el portátil?';
UPDATE faqs SET question_en = 'What coffee do you use? Do you sell coffee beans?' WHERE question = '¿Qué café usáis? ¿Vendéis café en grano?';
UPDATE faqs SET question_en = 'Do you have a terrace?' WHERE question = '¿Tenéis terraza?';
UPDATE faqs SET question_en = 'Do you have a kids'' menu or high chairs?' WHERE question = '¿Ofrecéis menú infantil o tronas?';
